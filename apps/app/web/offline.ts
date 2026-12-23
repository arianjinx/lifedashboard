declare const VERSION: string;
declare const FILES: string[];

interface Lasting extends Event {
  waitUntil: (work: Promise<unknown>) => void;
}
interface Fetching extends Event {
  request: Request;
  respondWith: (answer: Promise<Response>) => void;
}
interface Scope {
  clients: { claim: () => Promise<void> };
  skipWaiting: () => Promise<void>;
  addEventListener: ((
    type: "install" | "activate" | "message",
    listener: (event: Lasting) => void
  ) => void) &
    ((type: "fetch", listener: (event: Fetching) => void) => void);
}

declare const self: Scope;
const CACHE = `life-${VERSION}`;

const save = async () => {
  const cache = await caches.open(CACHE);
  await Promise.all(
    FILES.map(async (file) => {
      const response = await fetch(file, {
        cache: "no-cache",
        redirect: "error",
      });
      if (!response.ok) {
        throw new Error(`${file} answered ${response.status}`);
      }
      await cache.put(file, response);
    })
  );
};

const tidy = async () => {
  const names = await caches.keys();
  await Promise.all(
    names
      .filter((name) => name.startsWith("life-") && name !== CACHE)
      .map(async (name) => await caches.delete(name))
  );
  await self.clients.claim();
};

const answer = async (request: Request, file: string) => {
  const cache = await caches.open(CACHE);
  return (await cache.match(file)) ?? (await fetch(request));
};

self.addEventListener("install", (event) => {
  event.waitUntil(save());
});
self.addEventListener("activate", (event) => {
  event.waitUntil(tidy());
});
self.addEventListener("message", (event) => {
  event.waitUntil(self.skipWaiting());
});
self.addEventListener("fetch", (event) => {
  const { origin, pathname } = new URL(event.request.url);
  if (
    event.request.method === "GET" &&
    origin === location.origin &&
    FILES.includes(pathname)
  ) {
    event.respondWith(answer(event.request, pathname));
  }
});
