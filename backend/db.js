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
CREATE INDEX IF NOT EXISTS idx_points_log_user ON points_log(user_id);
CREATE INDEX IF NOT EXISTS idx_referrals_inviter ON referrals(inviter_id);
`);

// إصلاح ترقيعي آمن لو قاعدة قديمة بدون عمود device_id
try { db.exec("ALTER TABLE users ADD COLUMN device_id TEXT;"); } catch (e) { /* موجود أصلاً */ }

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
function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, name: u.name, email: u.email, role: u.role,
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

module.exports = { db, genReferralCode, uniqueReferralCode, publicUser, addPoints, getProgress, setProgress, todayStr, yesterdayStr };
