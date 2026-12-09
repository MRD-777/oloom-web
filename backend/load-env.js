"use strict";
/* علوم متكاملة — تحميل متغيرات backend/.env بدون أي حزمة خارجية.
   يُستدعى في أول سطر من server.js و auth.js، قبل قراءة JWT_SECRET.
   - يقرأ backend/.env فقط إن وُجد؛ غيابه عادي (يُستخدم متغير بيئة النظام أو الافتراضي).
   - لا يكتب فوق متغير موجود أصلاً (مثلاً $env:JWT_SECRET في PowerShell يفوز دائماً).
   - الصيغة: سطر لكل متغير KEY=VALUE، و # تعليق، وقيم بين "..." أو '...' تُفك.
   - ملف .env مستثنى من Git في .gitignore، فلا يُرفع أبداً. */
const fs = require("fs");
const path = require("path");

function loadEnv() {
  const envPath = path.join(__dirname, ".env");
  let text;
  try { text = fs.readFileSync(envPath, "utf8"); } catch (e) { return false; }
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (key && !(key in process.env)) process.env[key] = value;
  }
  return true;
}

loadEnv();
module.exports = { loadEnv };
