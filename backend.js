/* علوم متكاملة — backend.js (v2)
   ملف الربط بين الواجهة والباك اند. يُحمّل آخر حاجة قبل </body>.
   - يعترض save(k,v) الأصلية: يحفظ محلياً كالعادة أولاً، وبعدين يزامن للسيرفر
     (debounced + queue في localStorage عند انقطاع النت وإعادة المحاولة تلقائياً).
   - لو السيرفر مش شغال، كل حاجة بتفضل شغالة أوفلاين زي ما هي — مفيش أي كسر.
   - مفاتيحه الخاصة (oloom_auth_token / oloom_sync_queue / oloom_pending_ref) مستثناة من المزامنة.
*/
(function () {
  "use strict";
  var TOKEN_KEY = "oloom_auth_token";
  var QUEUE_KEY = "oloom_sync_queue";
  var DEVICE_KEY = "oloom_device_id";
  var REF_KEY = "oloom_pending_ref";
  var SYNC_EXCLUDE = ["oloom_auth_token", "oloom_sync_queue", "oloom_api_base", "oloom_pending_ref", "oloom_device_id"];

  function qs(name) { try { return new URLSearchParams(window.location.search).get(name); } catch (e) { return null; } }
  function apiBase() {
    var p = qs("api");
    if (p) { try { localStorage.setItem("oloom_api_base", p); } catch (e) {} return p.replace(/\/$/, ""); }
    try { var s = localStorage.getItem("oloom_api_base"); if (s) return s.replace(/\/$/, ""); } catch (e) {}
    // لو الواجهة متخدمة من نفس السيرفر (بورت 3000) استخدم نفس الأصل، غير كده localhost:3000
    if (window.location.protocol && window.location.protocol.indexOf("http") === 0 && window.location.port === "3000") return window.location.origin;
    return "http://localhost:3000";
  }
  var API = apiBase();

  function lsGet(k, d) { try { var v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function getToken() { try { return localStorage.getItem(TOKEN_KEY); } catch (e) { return null; } }
  function setToken(t) { try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); } catch (e) {} }
  function deviceId() {
    var id = null;
    try { id = localStorage.getItem(DEVICE_KEY); } catch (e) {}
    if (!id) { id = "dev-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10); try { localStorage.setItem(DEVICE_KEY, id); } catch (e) {} }
    return id;
  }
  function setMsg(id, html) { var el = document.getElementById(id); if (el) el.innerHTML = html; }
  function setSyncStatus(txt) { setMsg("oloomSyncStatus", txt); }

  // التقاط كود الدعوة من الرابط ?ref=CODE
  (function captureRef() {
    var ref = qs("ref");
    if (ref) { try { localStorage.setItem(REF_KEY, ref.trim().toUpperCase()); } catch (e) {} }
  })();

  function api(path, opts) {
    opts = opts || {};
    opts.headers = opts.headers || {};
    var t = getToken();
    if (t) opts.headers.Authorization = "Bearer " + t;
    if (opts.body && typeof opts.body !== "string") { opts.body = JSON.stringify(opts.body); opts.headers["Content-Type"] = "application/json"; }
    return fetch(API + path, opts).then(function (r) {
      return r.json().catch(function () { return { ok: false, error: "bad_json", status: r.status }; });
    });
  }

  /* ---------- اعتراض save() ---------- */
  var origSave = window.save;
  var syncTimer = null, syncing = false;
  function queueSyncKey(k) {
    if (!getToken()) return; // ضيف أوفلاين: مفيش مزامنة
    if (SYNC_EXCLUDE.indexOf(k) >= 0 || k.indexOf("oloom_") !== 0) return;
    var q = lsGet(QUEUE_KEY, {});
    q[k] = 1;
    lsSet(QUEUE_KEY, q);
    scheduleFlush();
  }
  function scheduleFlush() {
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(flushSync, 1200);
  }
  function flushSync() {
    if (syncing || !getToken()) return Promise.resolve(false);
    var q = lsGet(QUEUE_KEY, {});
    var keys = Object.keys(q);
    if (!keys.length) return Promise.resolve(true);
    syncing = true;
    setSyncStatus("⏳ جاري المزامنة…");
    var data = {};
    keys.forEach(function (k) { var v = lsGet(k, undefined); if (v !== undefined) data[k] = v; });
    return api("/api/sync", { method: "POST", body: { data: data } }).then(function (res) {
      syncing = false;
      if (res && res.ok) {
        var q2 = lsGet(QUEUE_KEY, {});
        keys.forEach(function (k) { delete q2[k]; });
        lsSet(QUEUE_KEY, q2);
        if (res.user) applyServerUser(res.user);
        if (res.referralReward && res.referralReward.paid) {
          if (window.celebrate) window.celebrate("🎉 مكافأة الدعوة وصلت! +50 نقطة ليك", 0);
          renderReferral();
        }
        setSyncStatus("✅ متزامن مع حسابك");
        return true;
      }
      if (res && res.error === "invalid_token") { setToken(null); setSyncStatus("⚠️ الجلسة انتهت — سجّل الدخول تاني"); return false; }
      setSyncStatus("📴 أوفلاين — هيتزامن لما النت يرجع");
      scheduleFlush();
      return false;
    }).catch(function () {
      syncing = false;
      setSyncStatus("📴 أوفلاين — هيتزامن لما النت يرجع");
      return false;
    });
  }
  if (typeof origSave === "function") {
    window.save = function (k, v) {
      try { origSave(k, v); } catch (e) {}
      try { queueSyncKey(k); } catch (e) {}
    };
  }

  function applyServerUser(u) {
    if (!u) return;
    try {
      if (typeof origSave === "function") {
        origSave("oloom_stars", u.stars);
        origSave("oloom_points", u.points);
        if (u.coins != null) origSave("oloom_coins", u.coins);
      }
    } catch (e) {}
    if (window.refreshHomeStats) { try { window.refreshHomeStats(); } catch (e) {} }
    if (window.refreshPointsUI) { try { window.refreshPointsUI(); } catch (e) {} }
  }

  function collectLocalProgress() {
    var data = {};
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf("oloom_") === 0 && SYNC_EXCLUDE.indexOf(k) < 0) {
          var v = lsGet(k, undefined);
          if (v !== undefined) data[k] = v;
        }
      }
    } catch (e) {}
    return data;
  }
  function mergeValue(localV, serverV) {
    if (Array.isArray(localV) && Array.isArray(serverV)) {
      var seen = {}, out = [];
      localV.concat(serverV).forEach(function (x) { var s = JSON.stringify(x); if (!seen[s]) { seen[s] = 1; out.push(x); } });
      return out;
    }
    if (typeof localV === "number" && typeof serverV === "number") return Math.max(localV, serverV);
    if (localV && serverV && typeof localV === "object" && typeof serverV === "object") {
      var m = {}; Object.keys(serverV).forEach(function (k) { m[k] = serverV[k]; }); Object.keys(localV).forEach(function (k) { m[k] = localV[k]; }); return m;
    }
    return localV == null ? serverV : localV;
  }
  function syncFromServer() {
    if (!getToken()) return Promise.resolve(false);
    return api("/api/sync").then(function (res) {
      if (!res || !res.ok || !res.data) return false;
      Object.keys(res.data).forEach(function (k) {
        if (SYNC_EXCLUDE.indexOf(k) >= 0) return;
        var merged = mergeValue(lsGet(k, undefined), res.data[k]);
        if (typeof origSave === "function") origSave(k, merged);
      });
      if (res.user) applyServerUser(res.user);
      return true;
    }).catch(function () { return false; });
  }
  function fullUpload() {
    if (!getToken()) return Promise.resolve(false);
    var data = collectLocalProgress();
    if (!Object.keys(data).length) return Promise.resolve(true);
    return api("/api/sync", { method: "POST", body: { data: data } }).then(function (res) {
      if (res && res.ok && res.user) applyServerUser(res.user);
      return !!(res && res.ok);
    }).catch(function () { return false; });
  }

  /* ---------- التسجيل / الدخول ---------- */
  function afterAuth(token, user) {
    setToken(token);
    var localUser = null;
    try { localUser = lsGet("oloom_user", null); } catch (e) {}
    var mergedUser = { role: user.role || "student", name: user.name, code: "", email: user.email, serverId: user.id, referral_code: user.referral_code };
    if (localUser && typeof localUser === "object") { mergedUser = Object.assign({}, localUser, mergedUser); }
    if (typeof origSave === "function") origSave("oloom_user", mergedUser);
    if (typeof window !== "undefined") window.user = mergedUser;
    // ارفع التقدم المحلي الأول، وبعدين اسحب أي تقدم أحدث من السيرفر، وبعدين اطلب مكافأة الدعوة
    return fullUpload().then(function () { return syncFromServer(); }).then(function () {
      return api("/api/referral/claim", { method: "POST", body: {} }).catch(function () { return null; });
    }).then(function (claim) {
      if (claim && claim.paid && window.celebrate) window.celebrate("🎉 مكافأة الدعوة وصلت! +50 نقطة", 0);
      if (window.enterHome) { try { window.enterHome(); } catch (e) {} }
      renderReferral();
      return true;
    });
  }
  function readCreds() {
    var emailEl = document.getElementById("oloomEmail"), passEl = document.getElementById("oloomPassword");
    var nameEl = document.getElementById("stuName");
    return {
      name: nameEl ? (nameEl.value || "").trim() : "",
      email: emailEl ? (emailEl.value || "").trim() : "",
      password: passEl ? passEl.value : "",
    };
  }
  window.oloomRegister = function () {
    var c = readCreds();
    var ref = null; try { ref = localStorage.getItem(REF_KEY); } catch (e) {}
    if (!c.name) { setMsg("oloomAuthMsg", '<div class="err">اكتب اسمك في خانة اسم اللاعب فوق الأول</div>'); return; }
    if (!c.email || !c.password) { setMsg("oloomAuthMsg", '<div class="err">اكتب الإيميل والباسورد عشان نعمل الحساب</div>'); return; }
    setMsg("oloomAuthMsg", "⏳ جاري إنشاء الحساب…");
    api("/api/auth/register", { method: "POST", body: { name: c.name, email: c.email, password: c.password, referralCode: ref, deviceId: deviceId() } })
      .then(function (res) {
        if (!res || !res.ok) { setMsg("oloomAuthMsg", '<div class="err">' + (res && res.message ? res.message : "حصل خطأ — اتأكد إن السيرفر شغال") + "</div>"); return; }
        try { localStorage.removeItem(REF_KEY); } catch (e) {}
        setMsg("oloomAuthMsg", '<div class="ok">✅ اتعمل حسابك! أهلاً بيك 🎉' + (res.referral ? "<br>🎁 جاي بدعوة — كمّل أول درس وتاخد 50 نقطة" : "") + "</div>");
        afterAuth(res.token, res.user);
      })
      .catch(function () { setMsg("oloomAuthMsg", '<div class="err">مش قادر أوصل للسيرفر — اتأكد إنه شغال على ' + API + "، أو كمّل كضيف أوفلاين</div>"); });
  };
  window.oloomLogin = function () {
    var c = readCreds();
    if (!c.email || !c.password) { setMsg("oloomAuthMsg", '<div class="err">اكتب الإيميل والباسورد</div>'); return; }
    setMsg("oloomAuthMsg", "⏳ جاري تسجيل الدخول…");
    api("/api/auth/login", { method: "POST", body: { email: c.email, password: c.password } })
      .then(function (res) {
        if (!res || !res.ok) { setMsg("oloomAuthMsg", '<div class="err">' + (res && res.message ? res.message : "الإيميل أو الباسورد غلط") + "</div>"); return; }
        setMsg("oloomAuthMsg", '<div class="ok">✅ أهلاً بيك تاني! جاري تحميل تقدمك…</div>');
        afterAuth(res.token, res.user);
      })
      .catch(function () { setMsg("oloomAuthMsg", '<div class="err">مش قادر أوصل للسيرفر — اتأكد إنه شغال على ' + API + "</div>"); });
  };
  window.oloomLogoutServer = function () {
    setToken(null);
    try { localStorage.removeItem(QUEUE_KEY); } catch (e) {}
    if (window.logout) { try { window.logout(); } catch (e) {} }
  };

  // ضيف أوفلاين: غلّف studentLogin الأصلية عشان لو فيه جلسة سيرفر قديمة تتزامن في الخلفية
  if (typeof window.studentLogin === "function") {
    var origStudentLogin = window.studentLogin;
    window.studentLogin = function () {
      var r = origStudentLogin.apply(this, arguments);
      if (getToken()) { fullUpload().then(function () { return syncFromServer(); }).catch(function () {}); }
      else {
        var ref = null; try { ref = localStorage.getItem(REF_KEY); } catch (e) {}
        if (ref) setMsg("loginMsg", '<div class="ok">🎁 جاي بدعوة (' + ref + ') — اعمل حساب بالإيميل والباسورد فوق عشان تاخد 50 نقطة بعد أول درس، بدل الدخول كضيف.</div>');
      }
      return r;
    };
  }
  if (typeof window.logout === "function") {
    var origLogout = window.logout;
    window.logout = function () { setToken(null); try { localStorage.removeItem(QUEUE_KEY); } catch (e) {} return origLogout.apply(this, arguments); };
  }

  /* ---------- الدعوات / الصدارة / اليومية ---------- */
  function esc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
  function renderReferral() {
    var box = document.getElementById("refBody");
    if (!box) return;
    if (!getToken()) {
      box.innerHTML = '<div class="card">سجّل حساب بالإيميل والباسورد من شاشة الدخول الأول، وهيظهر لك هنا لينك الدعوة الخاص بيك.<br><span class="small">الدخول كضيف بيشتغل أوفلاين بس من غير دعوات ولا حفظ على السيرفر.</span></div>';
      return;
    }
    api("/api/referral/me").then(function (res) {
      if (!res || !res.ok) { box.innerHTML = '<div class="card">مش قادر أوصل للسيرفر دلوقتي — جرّب تاني.</div>'; return; }
      var rows = (res.invites || []).map(function (iv) {
        return "<tr><td>" + esc(iv.name) + "</td><td>" + (iv.reward_paid ? "✅ اتدفعت" : "⏳ بعد أول درس") + "</td><td>" + esc(iv.invited_at || "") + "</td></tr>";
      }).join("") || '<tr><td colspan="3">لسه محدش سجّل من لينكك — ابعت اللينك لأصحابك!</td></tr>';
      box.innerHTML =
        '<div class="card"><h3>🔗 لينك الدعوة بتاعك</h3>' +
        '<p>ابعت اللينك ده لأصحابك: كل واحد يسجّل ويكمّل أول درس، <b>إنت تاخد 100 نقطة وهو ياخد 50 نقطة</b>.</p>' +
        '<input id="refLinkInput" readonly value="' + esc(res.link) + '" style="direction:ltr;text-align:center;font-weight:700">' +
        '<button class="btn" onclick="oloomCopyRef()">📋 انسخ اللينك</button>' +
        '<div class="small" id="refCopyMsg"></div>' +
        '<div class="stat"><span>كودك</span><b style="direction:ltr">' + esc(res.referral_code) + '</b></div>' +
        '<div class="stat"><span>عدد اللي دعوتهم</span><b>' + res.invite_count + '</b></div>' +
        '<div class="stat"><span>مكافآت اتدفعت</span><b>' + res.rewarded_count + '</b></div>' +
        '<div class="stat"><span>نقاط كسبتها من الدعوات</span><b>🪙 ' + res.points_earned + '</b></div>' +
        '<button class="btn alt" onclick="oloomClaimReferral()">🎁 اطلب مكافأة دعوة معلّقة</button><div class="small" id="refClaimMsg"></div></div>' +
        '<div class="card"><h3>👥 اللي دعوتهم</h3><table><tr><th>الاسم</th><th>المكافأة</th><th>التاريخ</th></tr>' + rows + "</table></div>";
    }).catch(function () { box.innerHTML = '<div class="card">مش قادر أوصل للسيرفر دلوقتي.</div>'; });
  }
  function renderLeaderboard() {
    var el = document.getElementById("lbList");
    if (!el) return;
    api("/api/leaderboard?limit=20").then(function (res) {
      if (!res || !res.ok) { el.innerHTML = "<p>الصدارة مش متاحة أوفلاين — شغّل السيرفر.</p>"; return; }
      el.innerHTML = (res.leaderboard || []).map(function (r) {
        var medal = r.rank === 1 ? "🥇" : r.rank === 2 ? "🥈" : r.rank === 3 ? "🥉" : r.rank + ".";
        return '<div class="stat"><span>' + medal + " " + esc(r.name) + '</span><b>🪙 ' + r.points + " &nbsp; ⭐ " + r.stars + "</b></div>";
      }).join("") || "<p>لسه مفيش حد في الصدارة.</p>";
    }).catch(function () { el.innerHTML = "<p>الصدارة مش متاحة أوفلاين.</p>"; });
  }
  function renderTasks() {
    var el = document.getElementById("dailyTasksList");
    if (!el) return;
    if (!getToken()) { el.innerHTML = "<p>سجّل حساب عشان المهام تتحسب على السيرفر — أو كمّلها أوفلاين عادي.</p>"; return; }
    api("/api/tasks").then(function (res) {
      if (!res || !res.ok) return;
      el.innerHTML = (res.tasks || []).map(function (t) {
        return '<div class="stat"><span>' + (t.done ? "✅ " : "⬜ ") + esc(t.title) + '</span><b>' + esc(t.progress || "") + "</b></div>";
      }).join("");
    }).catch(function () {});
  }
  window.openReferral = function () {
    if (window.show) { try { window.show("scr-referral"); } catch (e) {} }
    renderReferral(); renderLeaderboard(); renderTasks();
    var d = document.getElementById("dailyStatus"); if (d) d.textContent = "";
  };
  window.oloomCopyRef = function () {
    var inp = document.getElementById("refLinkInput");
    if (!inp) return;
    function done() { setMsg("refCopyMsg", "✅ اتنسخ! ابعته لأصحابك"); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(inp.value).then(done, function () { inp.select(); document.execCommand("copy"); done(); });
    else { inp.select(); try { document.execCommand("copy"); } catch (e) {} done(); }
  };
  window.oloomClaimReferral = function () {
    api("/api/referral/claim", { method: "POST", body: {} }).then(function (res) {
      setMsg("refClaimMsg", res && res.paid ? '<div class="ok">🎉 اتدفعت! +50 نقطة ليك و+100 للداعي</div>' : "<div class=\"small\">" + esc(res && res.message ? res.message : "لسه مفيش مكافأة معلّقة") + "</div>");
      if (res && res.paid && res.user) applyServerUser(res.user);
      renderReferral();
    }).catch(function () { setMsg("refClaimMsg", "مش قادر أوصل للسيرفر دلوقتي."); });
  };
  window.oloomClaimDaily = function () {
    api("/api/daily/claim", { method: "POST", body: {} }).then(function (res) {
      var el = document.getElementById("dailyStatus");
      if (res && res.ok) {
        if (el) el.innerHTML = '<div class="ok">🎉 خدت ' + res.reward + " نقطة! streak: " + res.streak + " يوم متتالي — ارجع بكرة 🔥</div>";
        if (typeof origSave === "function") origSave("oloom_points", res.points);
        if (window.refreshPointsUI) window.refreshPointsUI();
        if (window.celebrate) window.celebrate("مكافأة يومية! +" + res.reward + " نقطة 🎉", 0);
        renderTasks();
      } else {
        if (el) el.innerHTML = '<div class="err">' + esc(res && res.message ? res.message : "مش قادر أوصل للسيرفر") + (res && res.streak ? " (streak: " + res.streak + ")" : "") + "</div>";
      }
    }).catch(function () { var el = document.getElementById("dailyStatus"); if (el) el.textContent = "مش قادر أوصل للسيرفر — جرّب لما النت يرجع."; });
  };
  window.oloomSyncNow = function () { lsSet(QUEUE_KEY, collectLocalProgressKeys()); return flushSync(); };
  function collectLocalProgressKeys() {
    var q = {}; var data = collectLocalProgress(); Object.keys(data).forEach(function (k) { q[k] = 1; }); return q;
  }

  window.OloomBackend = {
    apiBase: API, getToken: getToken, isLoggedIn: function () { return !!getToken(); },
    syncNow: window.oloomSyncNow, syncFromServer: syncFromServer, fullUpload: fullUpload,
    register: window.oloomRegister, login: window.oloomLogin,
    openReferral: window.openReferral, claimDaily: window.oloomClaimDaily,
    renderReferral: renderReferral, renderLeaderboard: renderLeaderboard, renderTasks: renderTasks,
  };

  // بداية: لو فيه جلسة قديمة، اسحب التقدم في الخلفية (من غير ما توقف الصفحة لو السيرفر مقفول)
  // عند إخفاء الصفحة: مزامنة أخيرة. (لا sendBeacon هنا: الـ API يحتاج Authorization header وbeacon لا يرسله)
  document.addEventListener("visibilitychange", function () { if (document.hidden) flushSync(); });
  if (getToken()) { setTimeout(function () { syncFromServer().catch(function () {}); }, 1500); }
})();
