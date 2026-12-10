"use strict";
/* علوم متكاملة — JWT + bcryptjs + middlewares */
require("./load-env"); // يقرأ backend/.env أولاً (إن وُجد) قبل قراءة JWT_SECRET
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { db, publicUser } = require("./db");

const JWT_SECRET = process.env.JWT_SECRET || "oloom-dev-secret-change-me-in-production";
const JWT_EXPIRES = process.env.JWT_EXPIRES || "30d";

function hashPassword(pw) { return bcrypt.hashSync(pw, 10); }
function verifyPassword(pw, hash) { return bcrypt.compareSync(pw, hash); }
function signToken(user) {
  return jwt.sign({ id: user.id, username: user.username || user.name, email: user.email, role: user.role }, JWT_SECRET, { expiresIn: JWT_EXPIRES });
}
function authRequired(req, res, next) {
  const h = req.headers.authorization || "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : (req.body && req.body.token) || req.query.token;
  if (!token) return res.status(401).json({ ok: false, error: "missing_token", message: "سجّل الدخول أولاً" });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(payload.id);
    if (!user) return res.status(401).json({ ok: false, error: "user_not_found" });
    req.user = user;
    req.userPublic = publicUser(user);
    next();
  } catch (e) {
    return res.status(401).json({ ok: false, error: "invalid_token", message: "الجلسة انتهت، سجّل الدخول تاني" });
  }
}
function requireTeacher(req, res, next) {
  if (req.user.role !== "teacher") {
    return res.status(403).json({ ok: false, error: "teacher_only", message: "الصفحة دي للمعلمة بس" });
  }
  next();
}
module.exports = { hashPassword, verifyPassword, signToken, authRequired, requireTeacher };
