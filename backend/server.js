"use strict";
/* علوم متكاملة — الباك اند v3 (الدخول باليوزر نيم؛ الإيميل عند إنشاء الحساب فقط)
   تشغيل:  cd backend && npm install && node server.js   (الافتراضي http://localhost:3000)
   السيرفر بيخدم الـ API على /api/* وبيخدم الواجهة الثابتة (index.html / lab.html / backend.js)
   من مجلد المشروع نفسه، فممكن تفتح http://localhost:3000/ على طول من غير سيرفر تاني.
   ملاحظة أمان: JWT_SECRET لازم يتغير في الإنتاج (متغير بيئة)، وقاعدة البيانات ملف oloom.db.
   ضع السيكرت في backend/.env (انسخ backend/.env.example إلى backend/.env) —
   الملف ده مش بيترفع على Git أبداً، ومتغير بيئة النظام يفوز عليه دائماً.
*/
require("./load-env"); // يقرأ backend/.env أولاً (إن وُجد) قبل أي require يقرأ JWT_SECRET
const path = require("path");
const express = require("express");
const cors = require("cors");
const { db, uniqueReferralCode, publicUser, addPoints, getProgress, setProgress, todayStr, yesterdayStr, recordDevice, userDevices, devicesIntersect } = require("./db");
const { hashPassword, verifyPassword, signToken, authRequired, requireTeacher } = require("./auth");

const PORT = Number(process.env.PORT || 3000);
const app = express();
app.use(cors());
app.use(express.json({ limit: "2mb" }));

// حد بسيط لمحاولات الدخول/التسجيل: 30 طلب في الدقيقة لكل IP
const authHits = new Map();
function authRateLimit(req, res, next) {
  const now = Date.now(), key = req.ip || "unknown";
  const arr = (authHits.get(key) || []).filter((t) => now - t < 60000);
  arr.push(now); authHits.set(key, arr);
  if (arr.length > 30) return res.status(429).json({ ok: false, error: "too_many_requests", message: "محاولات كتير، استنى دقيقة وحاول تاني" });
  next();
}
function isEmail(s) { return typeof s === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s.trim()); }
/* v3: اليوزر نيم 3-20 حرف — حروف عربية أو لاتينية وأرقام و _ و - */
function isUsername(s) {
  return typeof s === "string" && (s = s.trim()).length >= 3 && s.length <= 20 &&
    /^[\u0600-\u06FFa-zA-Z0-9_\-]+$/.test(s);
}
function normCode(s) { return String(s || "").trim().toUpperCase().replace(/\s+/g, ""); }

/* ---------- مكافأة الدعوة: تُدفع مرة واحدة بعد أول درس مكتمل ---------- */
function tryPayReferralReward(userId) {
  const ref = db.prepare("SELECT * FROM referrals WHERE invitee_id = ? AND reward_paid = 0").get(userId);
  if (!ref) return null;
  const prog = getProgress(userId);
  const lessons = prog.oloom_lessons_done;
  if (!Array.isArray(lessons) || lessons.length < 1) return null; // لسه مخلّصش أول درس
  /* فحص تاني وقت الصرف: لو الجديد دخل من جهاز الداعي في أي وقت (مثلاً سجّل
     من جهاز تاني وبعدين دخل من جهاز الداعي)، المكافأة تتمنع وتتعلّم blocked
     عشان متتدفعش بعدين. */
  if (devicesIntersect(ref.inviter_id, userId)) {
    db.prepare("UPDATE referrals SET blocked = 1 WHERE id = ?").run(ref.id);
    return null;
  }
  const invitee = db.prepare("SELECT name FROM users WHERE id = ?").get(userId);
  db.prepare("UPDATE referrals SET reward_paid = 1 WHERE id = ?").run(ref.id);
  const inviterPoints = addPoints(ref.inviter_id, 100, "referral_inviter:" + (invitee ? invitee.name : userId));
  const inviteePoints = addPoints(userId, 50, "referral_invitee");
  setProgress(userId, "oloom_points", inviteePoints); // أبقِ صف التقدم متوافقاً مع رصيد المستخدم
  return { paid: true, inviter_points: inviterPoints, invitee_points: inviteePoints, inviter_id: ref.inviter_id };
}

app.get("/api/health", (req, res) => res.json({ ok: true, service: "oloom-backend", version: "3.0.0", time: new Date().toISOString() }));

/* ---------- التسجيل والدخول ---------- */
app.post("/api/auth/register", authRateLimit, (req, res) => {
  /* v3: التسجيل باليوزر نيم + إيميل + باسورد. الاسم المعروض = اليوزر نيم.
     (حقل name القديم مقبول كبديل لليوزر نيم لتوافق العملاء القدامى فقط.) */
  const username = String(req.body.username || req.body.name || "").trim();
  const name = username;
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const referralCode = normCode(req.body.referralCode || req.body.ref || req.query.ref || "");
  const deviceId = String(req.body.deviceId || "").trim() || null;
  const teacherCode = String(req.body.teacherCode || "").trim();
  if (!isUsername(username)) return res.status(400).json({ ok: false, error: "bad_username", message: "اليوزر نيم لازم 3-20 حرف (حروف وأرقام و _ و -)" });
  if (!isEmail(email)) return res.status(400).json({ ok: false, error: "bad_email", message: "الإيميل مش صحيح" });
  if (password.length < 6) return res.status(400).json({ ok: false, error: "bad_password", message: "الباسورد لازم 6 حروف على الأقل" });
  if (db.prepare("SELECT id FROM users WHERE LOWER(username) = LOWER(?)").get(username)) {
    return res.status(409).json({ ok: false, error: "username_exists", message: "اليوزر نيم ده مستخدم قبل كده — جرّب واحد تاني" });
  }
  if (db.prepare("SELECT id FROM users WHERE email = ?").get(email)) {
    return res.status(409).json({ ok: false, error: "email_exists", message: "الإيميل ده مسجل قبل كده — جرّب تسجيل الدخول" });
  }
  /* منع الدعوة الذاتية: الفحص القديم كان بيقارن users.device_id بس وبيتخطى
     الفحص خالص لو device_id بتاع الداعي NULL (حسابات قديمة) — ودي كانت الثغرة.
     دلوقتي الفحص بيقارن كل أجهزة الداعي المسجلة (جدول devices + device_id).
     التسجيل نفسه بيكمل عادي، بس الدعوة بتتلغي ومن غير مكافأة. */
  let inviter = null, referralBlockedReason = null;
  if (referralCode) {
    inviter = db.prepare("SELECT * FROM users WHERE referral_code = ?").get(referralCode);
    if (!inviter) return res.status(400).json({ ok: false, error: "bad_referral", message: "كود الدعوة ده مش موجود" });
    if (deviceId && userDevices(inviter.id).has(deviceId)) {
      referralBlockedReason = "same_device";
      inviter = null;
    }
  }
  const role = teacherCode === "2025" ? "teacher" : "student";
  const code = uniqueReferralCode();
  const info = db.prepare(
    "INSERT INTO users (username, name, email, password_hash, role, referral_code, referred_by, device_id) VALUES (?,?,?,?,?,?,?,?)"
  ).run(username, name, email, hashPassword(password), role, code, inviter ? inviter.id : null, deviceId);
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(info.lastInsertRowid);
  if (deviceId) recordDevice(user.id, deviceId); // سجّل جهاز الحساب الجديد
  if (inviter) {
    db.prepare("INSERT OR IGNORE INTO referrals (inviter_id, invitee_id) VALUES (?,?)").run(inviter.id, user.id);
  }
  const token = signToken(user);
  res.status(201).json({
    ok: true, token, user: publicUser(user),
    referral: inviter ? { inviter: inviter.name, pending: true, message: "كمّل أول درس عشان تاخد 50 نقطة والداعي ياخد 100" } : null,
    referral_blocked: referralBlockedReason,
  });
});

app.post("/api/auth/login", authRateLimit, (req, res) => {
  /* v3: الدخول باليوزر نيم. الإيميل مقبول كبديل للتوافق مع الحسابات القديمة
     فقط، دون إظهاره في الواجهة. */
  const identifier = String(req.body.username || req.body.login || req.body.email || "").trim();
  const password = String(req.body.password || "");
  const deviceId = String(req.body.deviceId || "").trim() || null;
  let user = null;
  if (identifier.includes("@")) {
    user = db.prepare("SELECT * FROM users WHERE email = ?").get(identifier.toLowerCase());
  } else if (identifier) {
    user = db.prepare("SELECT * FROM users WHERE LOWER(username) = LOWER(?)").get(identifier);
    if (!user) user = db.prepare("SELECT * FROM users WHERE email = ?").get(identifier.toLowerCase());
  }
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ ok: false, error: "bad_credentials", message: "اليوزر نيم أو الباسورد غلط" });
  }
  /* ربط الجهاز بالحساب عند كل دخول — ده اللي بيملا سجل الأجهزة للحسابات
     القديمة اللي device_id بتاعها فاضي، وبيقفل ثغرة الـ NULL. */
  if (deviceId) recordDevice(user.id, deviceId);
  res.json({ ok: true, token: signToken(user), user: publicUser(user) });
});

app.get("/api/me", authRequired, (req, res) => {
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
  res.json({ ok: true, user: publicUser(user) });
});

/* ---------- مزامنة التقدم ---------- */
const SYNC_EXCLUDE = new Set(["oloom_auth_token", "oloom_sync_queue", "oloom_api_base", "oloom_pending_ref", "oloom_device_id"]);
app.post("/api/sync", authRequired, (req, res) => {
  const incoming = (req.body && req.body.data && typeof req.body.data === "object") ? req.body.data : (req.body || {});
  const synced = [];
  for (const [k, v] of Object.entries(incoming)) {
    if (!k.startsWith("oloom_") || SYNC_EXCLUDE.has(k)) continue;
    setProgress(req.user.id, k, v);
    synced.push(k);
  }
  // عدّادات النجوم/النقاط/العملات: تُحدَّث فقط لو المزامنة الحالية بعتت المفتاح ده فعلاً.
  // (إصلاح: قراءة القيمة المخزنة قديماً كانت بترجّع النقاط لقيمة قديمة وتضيّع مكافأة الدعوة)
  const prog = getProgress(req.user.id);
  if (Object.prototype.hasOwnProperty.call(incoming, "oloom_stars")) {
    const stars = Number(prog.oloom_stars);
    if (Number.isFinite(stars)) db.prepare("UPDATE users SET stars = ? WHERE id = ?").run(Math.max(0, Math.trunc(stars)), req.user.id);
  }
  if (Object.prototype.hasOwnProperty.call(incoming, "oloom_points")) {
    const points = Number(prog.oloom_points);
    if (Number.isFinite(points)) db.prepare("UPDATE users SET points = ? WHERE id = ?").run(Math.max(0, Math.trunc(points)), req.user.id);
  }
  if (Object.prototype.hasOwnProperty.call(incoming, "oloom_coins")) {
    const coins = Number(prog.oloom_coins);
    if (Number.isFinite(coins)) db.prepare("UPDATE users SET coins = ? WHERE id = ?").run(Math.max(0, Math.trunc(coins)), req.user.id);
  }
  // نتائج الامتحانات: حفظ منفصل للمعلمة (منع تكرار نفس النتيجة)
  if (Array.isArray(prog.oloom_results)) {
    for (const r of prog.oloom_results.slice(-50)) {
      if (!r || typeof r !== "object") continue;
      const exists = db.prepare("SELECT id FROM exam_results WHERE user_id = ? AND exam = ? AND score = ? AND date = ?")
        .get(req.user.id, String(r.exam || ""), Number(r.score || 0), String(r.date || ""));
      if (!exists) {
        db.prepare("INSERT INTO exam_results (user_id, exam, score, total, date, raw) VALUES (?,?,?,?,?,?)")
          .run(req.user.id, String(r.exam || ""), Number(r.score || 0), Number(r.total || 0), String(r.date || ""), JSON.stringify(r));
      }
    }
  }
  const referralReward = tryPayReferralReward(req.user.id);
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
  res.json({ ok: true, synced, referralReward, user: publicUser(user) });
});

app.get("/api/sync", authRequired, (req, res) => {
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
  res.json({ ok: true, user: publicUser(user), data: getProgress(req.user.id) });
});

/* ---------- النقاط ---------- */
app.post("/api/points/add", authRequired, (req, res) => {
  let amount = Math.trunc(Number(req.body.amount) || 0);
  const reason = String(req.body.reason || "manual").slice(0, 120);
  if (!amount || Math.abs(amount) > 10000) return res.status(400).json({ ok: false, error: "bad_amount" });
  const balance = addPoints(req.user.id, amount, reason);
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
  // أبقِ نسخة localStorage متوافقة: حدّث تقدّم oloom_points
  setProgress(req.user.id, "oloom_points", user.points);
  res.json({ ok: true, points: balance, user: publicUser(user) });
});

/* ---------- لوحة الصدارة ---------- */
app.get("/api/leaderboard", (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit || 20), 1), 50);
  const rows = db.prepare(
    "SELECT id, username, name, stars, points, level FROM users WHERE role = 'student' ORDER BY points DESC, stars DESC LIMIT ?"
  ).all(limit);
  res.json({ ok: true, leaderboard: rows.map((r, i) => ({ rank: i + 1, ...r, name: r.username || r.name })) });
});

/* ---------- الدعوات ---------- */
app.get("/api/referral/me", authRequired, (req, res) => {
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
  const origin = (req.headers.origin || "").replace(/\/$/, "") || (req.protocol + "://" + req.get("host"));
  const invites = db.prepare(
    "SELECT u.id, u.name, u.created_at, r.reward_paid, r.created_at AS invited_at FROM referrals r JOIN users u ON u.id = r.invitee_id WHERE r.inviter_id = ? ORDER BY r.created_at DESC"
  ).all(user.id);
  const earnedRow = db.prepare("SELECT COALESCE(SUM(amount),0) AS s FROM points_log WHERE user_id = ? AND reason LIKE 'referral_inviter%'").get(user.id);
  res.json({
    ok: true,
    referral_code: user.referral_code,
    link: origin + "/?ref=" + user.referral_code,
    invites, invite_count: invites.length,
    rewarded_count: invites.filter((x) => x.reward_paid).length,
    points_earned: earnedRow.s,
    rewards: { inviter: 100, invitee: 50, rule: "الداعي 100 نقطة والجديد 50 نقطة بعد أول درس مكتمل" },
  });
});

app.post("/api/referral/claim", authRequired, (req, res) => {
  const paid = tryPayReferralReward(req.user.id);
  if (!paid) {
    const ref = db.prepare("SELECT * FROM referrals WHERE invitee_id = ?").get(req.user.id);
    if (!ref) return res.json({ ok: true, paid: false, message: "مفيش دعوة معلّقة على حسابك" });
    if (ref.blocked) return res.json({ ok: true, paid: false, message: "الدعوة دي اتمنعت لأنها من نفس جهاز الداعي" });
    if (ref.reward_paid) return res.json({ ok: true, paid: false, message: "المكافأة اتدفعت قبل كده" });
    return res.json({ ok: true, paid: false, message: "كمّل أول درس الأول وبعدين اطلب المكافأة" });
  }
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
  res.json({ ok: true, paid: true, reward: paid, user: publicUser(user) });
});

/* ---------- المكافأة اليومية + streak ---------- */
app.post("/api/daily/claim", authRequired, (req, res) => {
  const today = todayStr();
  const existing = db.prepare("SELECT * FROM daily_claims WHERE user_id = ? AND claim_date = ?").get(req.user.id, today);
  if (existing) return res.status(409).json({ ok: false, error: "already_claimed", message: "خدت مكافأة النهاردة خلاص — ارجع بكرة", streak: existing.streak, reward: existing.reward });
  const prev = db.prepare("SELECT * FROM daily_claims WHERE user_id = ? AND claim_date = ?").get(req.user.id, yesterdayStr());
  const streak = prev ? prev.streak + 1 : 1;
  const reward = Math.min(20 + (streak - 1) * 5, 50);
  db.prepare("INSERT INTO daily_claims (user_id, claim_date, streak, reward) VALUES (?,?,?,?)").run(req.user.id, today, streak, reward);
  const balance = addPoints(req.user.id, reward, "daily:" + today);
  setProgress(req.user.id, "oloom_points", balance);
  res.json({ ok: true, reward, streak, points: balance, date: today });
});

/* ---------- مهام يومية بسيطة (محسوبة من التقدم) ---------- */
app.get("/api/tasks", authRequired, (req, res) => {
  const prog = getProgress(req.user.id);
  const lessons = Array.isArray(prog.oloom_lessons_done) ? prog.oloom_lessons_done.length : 0;
  const exams = Array.isArray(prog.oloom_results) ? prog.oloom_results.length : 0;
  const labs = prog.oloom_lab_done && typeof prog.oloom_lab_done === "object" ? Object.keys(prog.oloom_lab_done).length : 0;
  const claimed = !!db.prepare("SELECT id FROM daily_claims WHERE user_id = ? AND claim_date = ?").get(req.user.id, todayStr());
  res.json({
    ok: true, tasks: [
      { id: "lesson", title: "أكمل درس النهاردة", done: lessons > 0, progress: lessons + " درس مكتمل" },
      { id: "exam", title: "حل امتحان أو تدريب", done: exams > 0, progress: exams + " نتيجة محفوظة" },
      { id: "lab", title: "جرّب تجربة في المعمل", done: labs > 0, progress: labs + " تجربة منجزة" },
      { id: "daily", title: "استلم المكافأة اليومية", done: claimed, progress: claimed ? "تم الاستلام" : "لسه ما استلمتهاش" },
    ],
  });
});

/* ---------- المعلمة: كل الطلبة ---------- */
app.get("/api/teacher/students", authRequired, requireTeacher, (req, res) => {
  const students = db.prepare("SELECT * FROM users WHERE role = 'student' ORDER BY points DESC, stars DESC").all();
  const out = students.map((s) => {
    const prog = getProgress(s.id);
    const lessons = Array.isArray(prog.oloom_lessons_done) ? prog.oloom_lessons_done.length : 0;
    const exams = db.prepare("SELECT COUNT(*) c FROM exam_results WHERE user_id = ?").get(s.id).c;
    const labs = prog.oloom_lab_done && typeof prog.oloom_lab_done === "object" ? Object.keys(prog.oloom_lab_done).length : 0;
    const last = db.prepare("SELECT MAX(updated_at) m FROM progress WHERE user_id = ?").get(s.id).m;
    return { id: s.id, username: s.username || s.name, name: s.name, email: s.email, stars: s.stars, points: s.points, level: s.level, lessons_done: lessons, exams, labs_done: labs, last_sync: last, created_at: s.created_at };
  });
  res.json({ ok: true, count: out.length, students: out });
});

/* ---------- الواجهة الثابتة (اختياري — يسهّل التشغيل من بورت واحد) ---------- */
app.use((req, res, next) => {
  if (req.path === "/backend" || req.path.startsWith("/backend/") || req.path === "/oloom.db") return res.status(404).send("not found");
  next();
});
app.use(express.static(path.join(__dirname, ".."), { index: "index.html" }));

app.use((req, res) => res.status(404).json({ ok: false, error: "not_found" }));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => { console.error(err); res.status(500).json({ ok: false, error: "server_error" }); });

if (require.main === module) {
  // تحذير واضح عند التشغيل بالسيكرت الافتراضي — لا يوقف السيرفر محلياً،
  // لكنه يذكّرك قبل أي نشر عام (أي حد يعرف السيكرت الافتراضي يقدر يزوّر توكن).
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET === "oloom-dev-secret-change-me-in-production") {
    console.log("⚠ تحذير: JWT_SECRET افتراضي — ضع سيكرت طويل عشوائي في backend/.env قبل النشر العام.");
  }
  app.listen(PORT, () => console.log("علوم متكاملة backend شغال على http://localhost:" + PORT + "  —  API على /api/* والواجهة على /"));
}
module.exports = app;
