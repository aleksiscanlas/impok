// Offline support: fresh pages when online, cached copies when not.
const CACHE = "impok-v1";

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => /^(impok|pondo)-/.test(key) && key !== CACHE).map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || new URL(request.url).origin !== location.origin) return;

  // Pages skip the browser's own cache, so a new version shows up at once.
  const fromNetwork = (fresh) =>
    fetch(request, fresh ? { cache: "no-cache" } : undefined).then((response) => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(request, copy));
      }
      return response;
    });

  // Built assets have hashed names, so a cached copy never goes stale.
  if (request.url.includes("/assets/")) {
    event.respondWith(caches.match(request).then((hit) => hit || fromNetwork(false)));
  } else {
    event.respondWith(
      fromNetwork(true).catch(() =>
        caches.match(request, { ignoreSearch: true }).then((hit) => hit || Response.error()),
      ),
    );
  }
});

// Reminders: the page stores the schedule; the browser may wake this now and then to check it.
const two = (value) => String(value).padStart(2, "0");
const dayOf = (date) => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
const ACTIONS = [
  { action: "add", title: "Add expense" },
  { action: "snooze", title: "Snooze 1 hour" },
];

function show(body) {
  return self.registration.showNotification("Impok 💸", { body, icon: "./icon-192.png", tag: "impok-reminders", actions: ACTIONS });
}

async function remindIfDue() {
  const cache = await caches.open("reminders-data");
  const snoozed = await cache.match("snooze");
  const now = new Date();
  if (snoozed && (await snoozed.json()).until <= now.getTime()) {
    await cache.delete("snooze");
    await show("Snooze is over. Ready to log today's spending?");
    return;
  }
  const saved = await cache.match("times");
  if (!saved) return;
  const schedule = await saved.json();
  if (!schedule.days.includes(now.getDay())) return;
  const clock = `${two(now.getHours())}:${two(now.getMinutes())}`;
  const passed = schedule.times.filter((time) => time <= clock).at(-1);
  if (!passed) return;
  const stamp = `${dayOf(now)} ${passed}`;
  if (stamp <= schedule.shown) return;
  await cache.put("times", new Response(JSON.stringify({ ...schedule, shown: stamp })));
  // Already logged today: nothing to remind.
  if (schedule.loggedOn === dayOf(now)) return;
  await show(schedule.messages[stamp] ?? "Time to log today's spending.");
}

self.addEventListener("periodicsync", (event) => {
  if (event.tag === "impok-reminders") event.waitUntil(remindIfDue());
});

async function openApp(action) {
  const windows = await self.clients.matchAll({ type: "window" });
  const open = windows[0];
  if (!open) return self.clients.openWindow(action === "add" ? `${self.registration.scope}?add` : self.registration.scope);
  if (action === "add") open.postMessage({ type: "add" });
  return open.focus();
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  if (event.action === "snooze") {
    const until = Date.now() + 3600000;
    event.waitUntil(caches.open("reminders-data").then((cache) => cache.put("snooze", new Response(JSON.stringify({ until })))));
  } else event.waitUntil(openApp(event.action));
});
