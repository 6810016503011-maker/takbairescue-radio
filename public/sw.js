self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }
  const title = payload.title || "กำลังพูดในช่อง";
  const options = {
    body: payload.body || "",
    tag: payload.tag || "talking",
    icon: "/icon-192.png?v=2",
    badge: "/favicon-32.png?v=2",
    renotify: true,
    silent: false,
    data: { url: payload.url || "/" },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = sameOriginUrl(
    event.notification.data && event.notification.data.url ? event.notification.data.url : "/",
  );
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if (!client.url.startsWith(self.location.origin)) continue;
        if (client.navigate) client.navigate(target);
        return client.focus();
      }
      return self.clients.openWindow(target);
    }),
  );
});

function sameOriginUrl(value) {
  try {
    const target = new URL(value || "/", self.location.origin);
    if (target.origin !== self.location.origin) return self.location.origin + "/";
    return target.href;
  } catch {
    return self.location.origin + "/";
  }
}
