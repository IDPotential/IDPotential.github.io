/* Lightweight Activity & Presentation Tracker for territory.website -> Firestore (activity_logs) */
(function () {
  var PROJECT_ID = "id-potential";
  var ENDPOINT = "https://firestore.googleapis.com/v1/projects/" + PROJECT_ID + "/databases/(default)/documents/activity_logs";

  function strVal(v) { return { stringValue: String(v == null ? "" : v).slice(0, 500) }; }

  function detectDevice() {
    var ua = navigator.userAgent || "";
    if (/Mobile|Android|iPhone|iPad/i.test(ua)) return "Mobile";
    return "Desktop";
  }

  function getCachedUser() {
    try {
      var u = window.__TR_USER || {};
      return {
        uid: u.uid || localStorage.getItem("tr_last_uid") || "guest",
        name: u.name || localStorage.getItem("tr_last_user_name") || "Гость"
      };
    } catch (_) {
      return { uid: "guest", name: "Гость" };
    }
  }

  function logActivity(eventType, details, overridePage) {
    try {
      var u = getCachedUser();
      var page = overridePage || (location.pathname + (location.hash ? location.hash.slice(0, 60) : ""));
      var body = {
        fields: {
          event: strVal(eventType || "page_view"),
          page: strVal(page || "/"),
          uid: strVal(u.uid),
          user_name: strVal(u.name),
          details: strVal(details || document.title || ""),
          device: strVal(detectDevice()),
          ref: strVal(document.referrer ? document.referrer.slice(0, 180) : ""),
          ts_iso: strVal(new Date().toISOString())
        }
      };
      fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        keepalive: true
      }).catch(function () {});
    } catch (_) {}
  }

  window.trLogActivity = logActivity;
  window.trSetLogUser = function (uid, name) {
    window.__TR_USER = { uid: uid || "guest", name: name || "Гость" };
    try {
      if (uid) localStorage.setItem("tr_last_uid", String(uid));
      if (name) localStorage.setItem("tr_last_user_name", String(name));
    } catch (_) {}
  };

  // Auto-log page view once per load
  if (!window.__TR_PAGE_LOGGED) {
    window.__TR_PAGE_LOGGED = true;
    var p = location.pathname || "/";
    var isPres = /^\/(idp|game|consult|bot|event|oleg|natali|ekaterina|kids|festival)(\/|$)/i.test(p);
    setTimeout(function () {
      logActivity(isPres ? "presentation_view" : "page_view", document.title || p);
    }, 600);
  }

  // Auto-log clicks on PDF / DOCX presentations and Telegram bot links
  document.addEventListener("click", function (e) {
    var a = e.target && e.target.closest ? e.target.closest("a") : null;
    if (!a || !a.getAttribute) return;
    var href = a.getAttribute("href") || "";
    if (/\.pdf(\?|$)/i.test(href) || /\.docx(\?|$)/i.test(href)) {
      logActivity("presentation_view", "Открыт файл: " + href);
    }
  }, true);
})();
