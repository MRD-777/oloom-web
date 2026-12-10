# ومضة v46 — الباك اند v3

## التشغيل
```bash
cd backend
npm install
node server.js
# السيرفر على http://localhost:3000
# الواجهة على http://localhost:3000/  (بيخدم index.html و lab.html و backend.js من مجلد المشروع)
# أو بشكل منفصل: python -m http.server 8095  من مجلد oloom-web-v46 ثم افتح http://127.0.0.1:8095/
#   وفي الحالة دي الواجهة بتكلم الباك اند على http://localhost:3000 تلقائياً،
#   ولو الباك اند على عنوان تاني: افتح الواجهة بـ ?api=http://HOST:3000
```

## متغيرات البيئة (اختياري)
```bash
PORT=3000
JWT_SECRET=غيّر-القيمة-دي-في-الإنتاج
DB_PATH=./oloom.db
```

### ملف `.env` (الطريقة الدائمة للسيكرت — بدون حزم إضافية)
السيرفر بيقرأ `backend/.env` تلقائياً عند التشغيل (ملف `backend/load-env.js`)،
ومتغير بيئة النظام (مثلاً `$env:JWT_SECRET` في PowerShell) يفوز عليه دائماً.
```bash
cd backend
copy .env.example .env        # على ويندوز — أو: cp .env.example .env
# افتح .env وحط في JWT_SECRET قيمة طويلة عشوائية (48 حرفاً على الأقل)
node server.js
```
- ملف `.env` مستثنى من Git في `.gitignore` — لا يُرفع أبداً، ولا تبعته لحد.
- لو السيكرت لسه افتراضي، السيرفر بيطبع تحذيراً عند التشغيل (وبيشتغل عادي محلياً).
- تغيير السيكرت يوقف التوكنات القديمة — سجّل دخول تاني بعدها، وده عادي قبل ما يكون فيه مستخدمون حقيقيون.

## الـ API
| الطريقة | المسار | وصف |
|---|---|---|
| POST | /api/auth/register | {username,email,password,referralCode?,deviceId?,teacherCode?} — teacherCode=2025 يعمل حساب معلمة |
| POST | /api/auth/login | {username,password} (يقبل الإيميل كبديل للتوافق مع الحسابات القديمة) |
| GET | /api/me | بياناتي (توكن) |
| POST | /api/sync | {data:{oloom_*:...}} — دمج التقدم المحلي + دفع مكافأة الدعوة لو أول درس خلص |
| GET | /api/sync | كل تقدمي من السيرفر |
| POST | /api/points/add | {amount,reason} |
| GET | /api/leaderboard | أعلى 20 طالب بالنقاط |
| GET | /api/referral/me | كودي ولينكي والمدعوين والنقاط المكتسبة |
| POST | /api/referral/claim | طلب مكافأة دعوة معلقة يدوياً |
| POST | /api/daily/claim | المكافأة اليومية + streak (20 + 5/يوم، حد أقصى 50) |
| GET | /api/tasks | مهام اليوم (درس/امتحان/معمل/يومية) |
| GET | /api/teacher/students | كل الطلبة (للمعلمة فقط) |
| GET | /api/health | فحص السيرفر |

## نظام الدعوة
- كل مستخدم ليه كود فريد `OLOOM-XXXXXX` ولينك `/?ref=CODE`.
- الداعي **100 نقطة** والجديد **50 نقطة**، وتُدفع مرة واحدة فقط بعد ما الجديد يكمّل **أول درس** (`oloom_lessons_done` غير فارغ).
- منع الغش: الإيميل unique، والدعوة الذاتية مستحيلة (الكود لازم يكون لمستخدم موجود)، ولو جهاز الجديد هو نفس جهاز الداعي الدعوة بتتلغي (بس التسجيل بيكمل).

## قاعدة البيانات
ملف `oloom.db` (node:sqlite المدمجة، WAL). الجداول: users, progress, points_log,
referrals, exam_results, daily_claims. لا حاجة لسيرفر داتابيز خارجي.

## الواجهة (backend.js)
يُحمّل آخر ملف في index.html. يعترض `save()` الأصلية: يحفظ محلياً أولاً ثم يزامن
debounced مع queue عند انقطاع النت. لو السيرفر مقفول، كل حاجة بتفضل شغالة أوفلاين.
