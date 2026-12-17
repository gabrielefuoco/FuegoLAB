/*
 * FuegoLAB — il pezzo di service worker che gestisce il **Web Push** (ticket 193).
 *
 * Non è il service worker: quello lo genera `vite-plugin-pwa` (Workbox) e questo file
 * viene importato con `workbox.importScripts` (vedi `web/vite.config.ts`). Così la PWA
 * continua a precachare e ad aggiornarsi come prima (`core/pwa/useAppUpdate.ts` non
 * cambia), e qui vivono solo i due eventi del push:
 *
 * - `push` → mostra la **notifica di sistema** con titolo e corpo brevi (il payload è
 *   `{ title, body, link, instanceId }`, scritto da `notify()` lato server);
 * - `notificationclick` → apre (o riporta in primo piano) il **bersaglio** della notifica,
 *   lo stesso percorso che aprirebbe il click nell'inbox.
 *
 * Il percorso si compone qui perché il service worker non vede il registro delle app: la
 * regola è quella di sempre (`basePath === "/<appId>"`, validata in
 * `shared/src/pluginValidation.ts`) — `app` → `/<appId>`, `instance` → `/<appId>/i/<id>`,
 * `chat` → `…/chat/<chatId>`, `artifact` → `…/artifacts?artefatto=<id>`.
 *
 * Funzioni pure (`normalizePush`, `urlForPush`) + listener: il test le prova senza browser
 * (`core/notifications/__tests__/pushSw.test.ts`).
 */

var PUSH_ICON = "/icons/icon-192.png";
var PUSH_BADGE = "/icons/icon-32.png";
var PUSH_FALLBACK_TITLE = "FuegoLAB";

/** Da `PushMessageData` al payload che serve: tollerante, mai un throw. */
function normalizePush(data) {
  var fallback = { title: PUSH_FALLBACK_TITLE, body: "", link: null, instanceId: null };
  if (!data) return fallback;
  var raw = null;
  try {
    raw = typeof data.json === "function" ? data.json() : JSON.parse(data.text());
  } catch (err) {
    return fallback;
  }
  if (!raw || typeof raw !== "object") return fallback;
  return {
    title:
      typeof raw.title === "string" && raw.title.trim() !== ""
        ? raw.title
        : PUSH_FALLBACK_TITLE,
    body: typeof raw.body === "string" ? raw.body : "",
    link: raw.link && typeof raw.link === "object" ? raw.link : null,
    instanceId: typeof raw.instanceId === "string" ? raw.instanceId : null,
  };
}

/** Dal payload al percorso dell'app. `"/"` quando non si può capire dove portare. */
function urlForPush(data) {
  var link = data && data.link;
  if (!link || typeof link.appId !== "string" || link.appId === "") return "/";
  var base = "/" + link.appId;
  var instanceId = typeof data.instanceId === "string" ? data.instanceId : "";
  var prefix = base + "/i/" + encodeURIComponent(instanceId);
  switch (link.kind) {
    case "app":
      return base;
    case "instance":
      return instanceId ? prefix : base;
    case "chat":
      return instanceId && typeof link.chatId === "string" && link.chatId
        ? prefix + "/chat/" + encodeURIComponent(link.chatId)
        : base;
    case "artifact":
      return instanceId && typeof link.artifactId === "string" && link.artifactId
        ? prefix + "/artifacts?artefatto=" + encodeURIComponent(link.artifactId)
        : base;
    default:
      return base;
  }
}

/** Apre il bersaglio: riusa una finestra dell'app se c'è, altrimenti ne apre una nuova. */
function openTarget(url) {
  var absolute = new URL(url, self.location.origin).href;
  return self.clients
    .matchAll({ type: "window", includeUncontrolled: true })
    .then(function (clientList) {
      var sameOrigin = null;
      for (var i = 0; i < clientList.length; i += 1) {
        var client = clientList[i];
        try {
          if (new URL(client.url).origin === self.location.origin) {
            sameOrigin = client;
            break;
          }
        } catch (err) {
          // URL illeggibile: non è una finestra nostra.
        }
      }
      if (!sameOrigin) return self.clients.openWindow(absolute);
      var focused =
        typeof sameOrigin.focus === "function"
          ? Promise.resolve(sameOrigin.focus()).catch(function () {})
          : Promise.resolve();
      return focused.then(function () {
        if (typeof sameOrigin.navigate === "function") {
          return Promise.resolve(sameOrigin.navigate(absolute))
            .then(function () {
              return undefined;
            })
            .catch(function () {
              // Finestra non controllata da questo worker: meglio aprirne una nuova che
              // lasciare il click senza effetto.
              return self.clients.openWindow(absolute);
            });
        }
        return self.clients.openWindow(absolute);
      });
    });
}

self.addEventListener("push", function (event) {
  var payload = normalizePush(event.data);
  var options = {
    body: payload.body,
    icon: PUSH_ICON,
    badge: PUSH_BADGE,
    data: { link: payload.link, instanceId: payload.instanceId },
  };
  event.waitUntil(self.registration.showNotification(payload.title, options));
});

self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  var url = urlForPush(event.notification.data || {});
  event.waitUntil(openTarget(url));
});
