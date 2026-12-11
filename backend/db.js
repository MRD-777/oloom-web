"use strict";
/* علوم متكاملة — طبقة قاعدة البيانات (node:sqlite المدمجة في Node 22+، بدون native deps).
   ملف واحد oloom.db بجانب server.js. كل القيم في progress تُحفظ JSON نصي. */
const path = require("path");
const { DatabaseSync } = require("node:sqlite");

const DB_PATH = process.env.DB_PATH || path.join(__dirname, "oloom.db");
const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student','teacher')),
  stars INTEGER NOT NULL DEFAULT 0,
  points INTEGER NOT NULL DEFAULT 0,
  coins INTEGER NOT NULL DEFAULT 0,
  level INTEGER NOT NULL DEFAULT 1,
  referral_code TEXT UNIQUE,
  referred_by INTEGER REFERENCES users(id),
  device_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS progress (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, key)
);
CREATE TABLE IF NOT EXISTS points_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS referrals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inviter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invitee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reward_paid INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (inviter_id, invitee_id)
);
CREATE TABLE IF NOT EXISTS exam_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  exam TEXT NOT NULL,
  score INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  date TEXT,
  raw TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS daily_claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  claim_date TEXT NOT NULL,
  streak INTEGER NOT NULL DEFAULT 1,
  reward INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, claim_date)
);
CREATE INDEX IF NOT EXISTS idx_users_points ON users(points DESC);
CREATE TABLE IF NOT EXISTS devices (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  first_seen TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, device_id)
);
CREATE INDEX IF NOT EXISTS idx_devices_device ON devices(device_id);
CREATE INDEX IF NOT EXISTS idx_points_log_user ON points_log(user_id);
CREATE INDEX IF NOT EXISTS idx_referrals_inviter ON referrals(inviter_id);
`);

// إصلاح ترقيعي آمن لو قاعدة قديمة بدون عمود device_id
try { db.exec("ALTER TABLE users ADD COLUMN device_id TEXT;"); } catch (e) { /* موجود أصلاً */ }
// إصلاح ترقيعي: عمود blocked في referrals (الدعوات الممنوعة لنفس الجهاز)
try { db.exec("ALTER TABLE referrals ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0;"); } catch (e) { /* موجود أصلاً */ }

/* v3: عمود username الفريد + migration آمنة لقواعد v2 القديمة.
   (ALTER TABLE في SQLite لا يقبل UNIQUE على العمود الجديد، فالفرادة تُفرض
   بفهرس فريد منفصل — والقيم NULL لا تتعارض في الفهرس الفريد.) */
try { db.exec("ALTER TABLE users ADD COLUMN username TEXT;"); } catch (e) { /* موجود أصلاً */ }
try { db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username);"); } catch (e) { /* موجود أصلاً */ }
try { db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_ci ON users(LOWER(username));"); } catch (e) { /* موجود أصلاً */ }

/* ملء username للحسابات القديمة (v2) التي بلا username:
   - من الاسم إن كان صالحاً كيوزر نيم، وإلا من الجزء قبل @ في الإيميل، وإلا user<id>.
   - عند التعارض يُضاف لاحقة رقمية. مثال: حساب mohamed القديم يبقى mohamed. */
function usernameCandidate(u) {
  const clean = (s) => String(s || "").trim().replace(/\s+/g, "_").replace(/[^\u0600-\u06FFa-zA-Z0-9_\-]/g, "").slice(0, 20);
  let c = clean(u.name);
  if (c.length < 3) c = clean(String(u.email || "").split("@")[0]);
  if (c.length < 3) c = "user" + u.id;
  return c;
}
function ensureUsernames() {
  const rows = db.prepare("SELECT id, name, email, username FROM users WHERE username IS NULL OR TRIM(username) = '' ORDER BY id").all();
  for (const u of rows) {
    let base = usernameCandidate(u), cand = base, n = 2;
    while (db.prepare("SELECT id FROM users WHERE LOWER(username) = LOWER(?) AND id <> ?").get(cand, u.id)) {
      cand = (base + n).slice(0, 20); n++;
      if (n > 999) { cand = "user" + u.id; break; }
    }
    db.prepare("UPDATE users SET username = ? WHERE id = ?").run(cand, u.id);
  }
}
try { ensureUsernames(); } catch (e) { console.error("username migration failed:", e.message); }

function genReferralCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return "OLOOM-" + code;
}
function uniqueReferralCode() {
  for (let i = 0; i < 20; i++) {
    const c = genReferralCode();
    const row = db.prepare("SELECT id FROM users WHERE referral_code = ?").get(c);
    if (!row) return c;
  }
  return "OLOOM-" + Date.now().toString(36).toUpperCase();
}
/* ---------- سجل الأجهزة: كل الأجهزة اللي دخل منها كل حساب ----------
   ده اللي بيقفل ثغرة الدعوة الذاتية بجد: الفحص القديم كان بيقارن جهاز
   واحد بس (users.device_id) وبيتخطى الفحص خالص لو كان NULL (حسابات قديمة).
   هنا بنسجّل كل جهاز عند التسجيل والدخول، والفحص بيقارن كل أجهزة الداعي
   بكل أجهزة الجديد — في التسجيل وكمان تاني وقت صرف المكافأة. */
function recordDevice(userId, deviceId) {
  if (!userId || !deviceId) return;
  deviceId = String(deviceId).trim().slice(0, 128);
  if (!deviceId) return;
  db.prepare("INSERT INTO devices (user_id, device_id) VALUES (?,?) ON CONFLICT(user_id, device_id) DO UPDATE SET last_seen = datetime('now')").run(userId, deviceId);
  db.prepare("UPDATE users SET device_id = ? WHERE id = ? AND (device_id IS NULL OR TRIM(device_id) = '')").run(deviceId, userId);
}
function userDevices(userId) {
  const set = new Set();
  db.prepare("SELECT device_id FROM devices WHERE user_id = ?").all(userId).forEach((r) => { if (r.device_id) set.add(r.device_id); });
  const u = db.prepare("SELECT device_id FROM users WHERE id = ?").get(userId);
  if (u && u.device_id) set.add(u.device_id);
  return set;
}
function devicesIntersect(userA, userB) {
  const a = userDevices(userA), b = userDevices(userB);
  for (const d of a) if (b.has(d)) return true;
  return false;
}
function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, username: u.username || u.name, name: u.name, email: u.email, role: u.role,
    stars: u.stars, points: u.points, coins: u.coins, level: u.level,
    referral_code: u.referral_code, referred_by: u.referred_by || null,
    created_at: u.created_at,
  };
}
function addPoints(userId, amount, reason) {
  amount = Math.trunc(Number(amount) || 0);
  if (!amount) return null;
  db.prepare("UPDATE users SET points = points + ? WHERE id = ?").run(amount, userId);
  db.prepare("INSERT INTO points_log (user_id, amount, reason) VALUES (?,?,?)").run(userId, amount, reason);
  return db.prepare("SELECT points FROM users WHERE id = ?").get(userId).points;
}
function getProgress(userId) {
  const rows = db.prepare("SELECT key, value FROM progress WHERE user_id = ?").all(userId);
  const out = {};
  for (const r of rows) { try { out[r.key] = JSON.parse(r.value); } catch (e) { out[r.key] = r.value; } }
  return out;
}
function setProgress(userId, key, value) {
  db.prepare(
    "INSERT INTO progress (user_id, key, value, updated_at) VALUES (?,?,?,datetime('now')) " +
    "ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')"
  ).run(userId, key, JSON.stringify(value));
}
/* التاريخ اليومي بتوقيت القاهرة (Africa/Cairo) وليس UTC، لأن الطلبة في مصر:
   الساعة 01:00 بعد منتصف الليل في القاهرة هي 23:00 UTC في اليوم السابق،
   فبحساب UTC كان اليوم "يقلب" بدري ساعتين ويخرب الـ streak والمكافأة اليومية. */
function cairoDateStr(d) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(d || new Date());
}
function todayStr(d) { return cairoDateStr(d); }
/* تاريخ أمس في القاهرة، محسوب من تاريخ القاهرة نفسه (وليس بطرح 24 ساعة من لحظة الآن) */
function yesterdayStr() {
  const [y, m, dd] = todayStr().split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, dd));
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
}

module.exports = { db, genReferralCode, uniqueReferralCode, publicUser, addPoints, getProgress, setProgress, todayStr, yesterdayStr, ensureUsernames, usernameCandidate, recordDevice, userDevices, devicesIntersect };
