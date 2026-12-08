#!/bin/bash
# علوم متكاملة — اختبار API v3 (الدخول باليوزر نيم)
# يمسح قاعدة البيانات المحلية ويعيد بناءها من الصفر، ثم يختبر التسجيل/الدخول/الدعوات/اليومية.
B=http://localhost:3000
rm -f ~/workspace/oloom-web-v46/backend/oloom.db*
cd ~/workspace/oloom-web-v46/backend && (PORT=3000 node server.js > /tmp/oloom-server.log 2>&1 &) ; echo $! > /tmp/oloom.pid
sleep 2
echo "== health =="; curl -s $B/api/health; echo
echo "== register inviter (username ahmed) =="; curl -s -X POST $B/api/auth/register -H 'Content-Type: application/json' -d '{"username":"ahmed","email":"ahmed@test.com","password":"secret123","deviceId":"dev-ahmed"}'; echo
echo "== register duplicate username (expect 409) =="; curl -s -o /dev/null -w "%{http_code}\n" -X POST $B/api/auth/register -H 'Content-Type: application/json' -d '{"username":"ahmed","email":"ahmed2@test.com","password":"secret123"}'
echo "== register duplicate username different case (expect 409) =="; curl -s -o /dev/null -w "%{http_code}\n" -X POST $B/api/auth/register -H 'Content-Type: application/json' -d '{"username":"Ahmed","email":"ahmed3@test.com","password":"secret123"}'
echo "== register duplicate email (expect 409) =="; curl -s -o /dev/null -w "%{http_code}\n" -X POST $B/api/auth/register -H 'Content-Type: application/json' -d '{"username":"ahmed2","email":"ahmed@test.com","password":"secret123"}'
echo "== register bad username too short (expect 400) =="; curl -s -o /dev/null -w "%{http_code}\n" -X POST $B/api/auth/register -H 'Content-Type: application/json' -d '{"username":"ab","email":"ab@test.com","password":"secret123"}'
echo "== login by username =="; curl -s -X POST $B/api/auth/login -H 'Content-Type: application/json' -d '{"username":"ahmed","password":"secret123"}' | python3 -c "import sys,json;d=json.load(sys.stdin);print('ok:',d['ok'],'username:',d['user']['username'],'name:',d['user']['name'])"
echo "== login by email compat (old accounts) =="; curl -s -X POST $B/api/auth/login -H 'Content-Type: application/json' -d '{"email":"ahmed@test.com","password":"secret123"}' | python3 -c "import sys,json;d=json.load(sys.stdin);print('ok:',d['ok'],'username:',d['user']['username'])"
echo "== login wrong password (expect 401) =="; curl -s -o /dev/null -w "%{http_code}\n" -X POST $B/api/auth/login -H 'Content-Type: application/json' -d '{"username":"ahmed","password":"wrong"}'
echo "== login wrong username (expect 401) =="; curl -s -o /dev/null -w "%{http_code}\n" -X POST $B/api/auth/login -H 'Content-Type: application/json' -d '{"username":"noone","password":"secret123"}'
TOKEN_A=$(curl -s -X POST $B/api/auth/login -H 'Content-Type: application/json' -d '{"username":"ahmed","password":"secret123"}' | python3 -c "import sys,json;print(json.load(sys.stdin)['token'])")
echo "TOKEN_A len: ${#TOKEN_A}"
CODE_A=$(curl -s $B/api/referral/me -H "Authorization: Bearer $TOKEN_A" | python3 -c "import sys,json;d=json.load(sys.stdin);print(d['referral_code'])")
echo "CODE_A: $CODE_A"
echo "== register invitee Sara with ref, own device =="; curl -s -X POST $B/api/auth/register -H 'Content-Type: application/json' -d "{\"username\":\"sara\",\"email\":\"sara@test.com\",\"password\":\"secret123\",\"referralCode\":\"$CODE_A\",\"deviceId\":\"dev-sara\"}"; echo
TOKEN_S=$(curl -s -X POST $B/api/auth/login -H 'Content-Type: application/json' -d '{"username":"sara","password":"secret123"}' | python3 -c "import sys,json;print(json.load(sys.stdin)['token'])")
echo "== referral/me for Ahmed before Sara finishes lesson =="; curl -s $B/api/referral/me -H "Authorization: Bearer $TOKEN_A"; echo
echo "== Sara sync with NO lessons (reward must NOT pay) =="; curl -s -X POST $B/api/sync -H "Authorization: Bearer $TOKEN_S" -H 'Content-Type: application/json' -d '{"data":{"oloom_user":{"role":"student","name":"sara"},"oloom_stars":5,"oloom_points":5,"oloom_lessons_done":[],"oloom_results":[]}}'; echo
echo "== Ahmed points after empty sync (expect 0) =="; curl -s $B/api/me -H "Authorization: Bearer $TOKEN_A"; echo
echo "== Sara sync WITH first lesson done =="; curl -s -X POST $B/api/sync -H "Authorization: Bearer $TOKEN_S" -H 'Content-Type: application/json' -d '{"data":{"oloom_lessons_done":[0],"oloom_stars":10,"oloom_points":10,"oloom_results":[{"name":"sara","exam":"تجريبي","score":8,"total":10,"date":"2026-12-07"}]}}'; echo
echo "== Ahmed after reward (expect points 100) =="; curl -s $B/api/me -H "Authorization: Bearer $TOKEN_A"; echo
echo "== Sara after reward (expect points 50+10 local? server points = local 10 then +50 = 60) =="; curl -s $B/api/me -H "Authorization: Bearer $TOKEN_S"; echo
echo "== Sara sync again (reward must NOT double-pay) =="; curl -s -X POST $B/api/sync -H "Authorization: Bearer $TOKEN_S" -H 'Content-Type: application/json' -d '{"data":{"oloom_lessons_done":[0,1]}}'; echo
echo "== Ahmed points still 100 =="; curl -s $B/api/me -H "Authorization: Bearer $TOKEN_A" | python3 -c "import sys,json;print(json.load(sys.stdin)['user']['points'])"
echo "== referral claim again (expect paid:false) =="; curl -s -X POST $B/api/referral/claim -H "Authorization: Bearer $TOKEN_S" -H 'Content-Type: application/json' -d '{}'; echo
echo "== GET sync Sara =="; curl -s $B/api/sync -H "Authorization: Bearer $TOKEN_S"; echo
echo "== points/add Sara +25 =="; curl -s -X POST $B/api/points/add -H "Authorization: Bearer $TOKEN_S" -H 'Content-Type: application/json' -d '{"amount":25,"reason":"test"}'; echo
echo "== daily claim Sara =="; curl -s -X POST $B/api/daily/claim -H "Authorization: Bearer $TOKEN_S" -H 'Content-Type: application/json' -d '{}'; echo
echo "== daily claim again (expect 409) =="; curl -s -o /dev/null -w "%{http_code}\n" -X POST $B/api/daily/claim -H "Authorization: Bearer $TOKEN_S" -H 'Content-Type: application/json' -d '{}'
echo "== leaderboard =="; curl -s $B/api/leaderboard; echo
echo "== tasks Sara =="; curl -s $B/api/tasks -H "Authorization: Bearer $TOKEN_S"; echo
echo "== teacher register + students =="; curl -s -X POST $B/api/auth/register -H 'Content-Type: application/json' -d '{"username":"teacher","email":"teacher@test.com","password":"secret123","teacherCode":"2025"}' | python3 -c "import sys,json;d=json.load(sys.stdin);print(d['user']['role'])"
TOKEN_T=$(curl -s -X POST $B/api/auth/login -H 'Content-Type: application/json' -d '{"username":"teacher","password":"secret123"}' | python3 -c "import sys,json;print(json.load(sys.stdin)['token'])")
curl -s $B/api/teacher/students -H "Authorization: Bearer $TOKEN_T"; echo
echo "== student calling teacher endpoint (expect 403) =="; curl -s -o /dev/null -w "%{http_code}\n" $B/api/teacher/students -H "Authorization: Bearer $TOKEN_S"
echo "== unauthenticated /api/me (expect 401) =="; curl -s -o /dev/null -w "%{http_code}\n" $B/api/me
echo "== self-referral attempt: register Omar with Ahmed code but same device as Ahmed (expect referral blocked, register ok) =="; curl -s -X POST $B/api/auth/register -H 'Content-Type: application/json' -d "{\"username\":\"omar\",\"email\":\"omar@test.com\",\"password\":\"secret123\",\"referralCode\":\"$CODE_A\",\"deviceId\":\"dev-ahmed\"}"; echo
echo "== bad referral code (expect 400) =="; curl -s -o /dev/null -w "%{http_code}\n" -X POST $B/api/auth/register -H 'Content-Type: application/json' -d '{"username":"baduser","email":"bad@test.com","password":"secret123","referralCode":"OLOOM-XXXXXX"}'
echo "== frontend served =="; curl -s -o /dev/null -w "index %{http_code} %{size_download} bytes\n" $B/ ; curl -s -o /dev/null -w "backend.js %{http_code} %{size_download} bytes\n" $B/backend.js ; curl -s -o /dev/null -w "lab.html %{http_code}\n" $B/lab.html ; curl -s -o /dev/null -w "js3d s3d-core %{http_code} %{size_download} bytes\n" $B/js3d/s3d-core.bundle.js
kill $(cat /tmp/oloom.pid) 2>/dev/null || true
echo DONE
