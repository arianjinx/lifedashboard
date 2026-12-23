import {
  claim,
  dayStart,
  forget,
  keepPage,
  keepUnsent,
  lastPage,
  restore,
} from "./kept";
import { watchTouch } from "./touch";

interface Surface {
  readonly dead: boolean;
  take: () => string;
  text: (name: "unsent" | "page" | "copied") => string;
  give: (
    name: "restore" | "show_page",
    text: string,
    ...before: number[]
  ) => boolean;
  settle: (status: number, body: string) => void;
  call: (
    name: "refresh" | "attention" | "dragging" | "edition" | "keep_clear",
    ...rest: number[]
  ) => number;
}
type Redraw = () => void;

const TOKEN_PAGE = "https://www.notion.so/developers/tokens";
const RETRY_MS = 5000;
const FONTS = ["LifeIcons", "LifeTitle", "LifeText", "LifeStrong", "LifeCode"];
const LOG_OUT = `/cdn-cgi/access/logout?returnTo=${encodeURIComponent(`${location.origin}/`)}`;

let surface: Surface | undefined;
let edition = 0;
let isLeaving = false;
let isGreeted = false;
let isAtRisk = false;
let redraw: Redraw | undefined;
let retry: ReturnType<typeof setTimeout> | undefined;

async function send(request: string): Promise<[status: number, body: string]> {
  const [head = "", ...body] = request.split("\n");
  const [method = "GET", path = "/", account = ""] = head.split(" ");
  try {
    const response = await fetch(path, {
      method,
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
      headers: {
        "x-requested-with": "XMLHttpRequest",
        "x-day-start": String(dayStart()),
        ...(method !== "GET" && account && { "x-account": account }),
      },
      ...(method !== "GET" && { body: body.join("\n") }),
    });
    if (response.type === "opaqueredirect") {
      return [401, ""];
    }
    return [response.status, await response.text()];
  } catch {
    return [0, ""];
  }
}

function warn(text: string) {
  const error = document.querySelector<HTMLElement>("#error");
  if (error) {
    error.textContent = text;
    error.hidden = !text;
  }
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    warn("This browser did not let the page copy.");
  }
}

function keep(next: Surface) {
  try {
    keepUnsent(next.text("unsent"));
    if (isAtRisk) {
      isAtRisk = false;
      warn("");
    }
  } catch {
    isAtRisk = true;
    warn(
      "This browser has no room to keep unsent changes. Leave this tab open until it says Synced."
    );
  }
  const now = next.call("edition");
  if (now !== edition) {
    edition = now;
    const page = next.text("page");
    if (page) {
      keepPage(page);
    }
  }
}

function open(next: Surface) {
  const page = lastPage();
  if (page) {
    next.give("show_page", page[0], Number(page[1]));
  }
  const clear = restore((text) => next.give("restore", text));
  keep(next);
  if (!isAtRisk) {
    clear();
  }
}

function leave(to: string) {
  isLeaving = true;
  location.assign(to);
}

function fit() {
  const view = visualViewport;
  const hasKeyboard =
    !!view && view.scale === 1 && innerHeight - view.height > 80;
  document.body.style.height = hasKeyboard ? `${view.height}px` : "";
  if (hasKeyboard) {
    scrollTo(0, 0);
  }
  const edge = document.querySelector("#edge")?.clientHeight ?? 0;
  surface?.call("keep_clear", hasKeyboard ? 0 : edge);
  redraw?.();
}

function pump(next: Surface, step: Redraw) {
  if (isLeaving) {
    return;
  }
  redraw = step;
  if (surface !== next) {
    surface = next;
    open(next);
    fit();
    return;
  }
  focusQuickDumpOnce();
  const attention = next.call("attention");
  if (attention === 3) {
    forget();
    leave(LOG_OUT);
    return;
  }
  keep(next);
  if (attention === 2) {
    leave("/api/sign-in");
    return;
  }
  if (attention === 4) {
    void copy(next.text("copied"));
  }
  if (attention === 5) {
    window.open(TOKEN_PAGE, "_blank", "noopener");
  }
  if (attention === 1) {
    retry ??= setTimeout(refresh, RETRY_MS);
  }
  const request = next.take();
  if (!request) {
    return;
  }
  void answer(next, step, request);
}

function focusQuickDumpOnce() {
  const field = document.querySelector<HTMLInputElement>(
    '#access input[aria-label^="Quick"]'
  );
  if (isGreeted || !field) {
    return;
  }
  isGreeted = true;
  const isIdle =
    document.activeElement === document.body &&
    !document.querySelector("#access-overlay button");
  if (
    isIdle &&
    innerWidth >= 1000 &&
    !matchMedia("(pointer: coarse)").matches
  ) {
    field.focus({ preventScroll: true });
  }
}

async function answer(next: Surface, step: Redraw, request: string) {
  const [status, body] = await send(request);
  next.settle(status, body);
  step();
}

function refresh() {
  clearTimeout(retry);
  retry = undefined;
  if (!surface || surface.dead) {
    return;
  }
  if (document.hidden && !surface.text("unsent")) {
    return;
  }
  surface.call("refresh");
  redraw?.();
}

addEventListener("online", refresh);
visualViewport?.addEventListener("resize", fit);
addEventListener("beforeunload", (event) => {
  if (isAtRisk && !isLeaving) {
    event.preventDefault();
  }
});
addEventListener("keydown", (event) => {
  const isSave = event.key === "Enter" && (event.metaKey || event.ctrlKey);
  if (isSave && event.target instanceof HTMLTextAreaElement) {
    event.preventDefault();
    document
      .querySelector<HTMLElement>(
        '#access-overlay [aria-label="Save"], #access-overlay [aria-label="Add item"], #access-overlay [aria-label="Sort it for me"]'
      )
      ?.click();
  }
});
addEventListener("storage", ({ key }) => {
  if (key === null || (key === "life.page" && !localStorage.getItem(key))) {
    refresh();
  }
});
document.addEventListener("visibilitychange", refresh);
Object.assign(globalThis, { lifePump: pump });
watchTouch(
  document.querySelector<HTMLElement>("#surface"),
  () => surface?.call("dragging") ?? 0
);

await claim();
await Promise.allSettled(
  FONTS.map(
    async (name) =>
      await document.fonts.load(
        `${/Title|Strong/u.test(name) ? "600" : "400"} 16px ${name}`
      )
  )
);
const host = "/blood/host.js";
await import(host);

async function saveForOffline() {
  const registration = await navigator.serviceWorker.register("/offline.js");
  const use = () => registration.waiting?.postMessage("use");
  use();
  registration.addEventListener("updatefound", () => {
    registration.installing?.addEventListener("statechange", use);
  });
}
if ("serviceWorker" in navigator) {
  try {
    await saveForOffline();
  } catch (error) {
    console.warn("This page can't open offline yet.", error);
  }
}
