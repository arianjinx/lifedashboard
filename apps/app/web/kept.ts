const UNSENT = "life.unsent.";
const PAGE = "life.page";
const UNREADABLE = "life.unreadable.";

const mine = UNSENT + crypto.randomUUID();
let unsent = "";
let claimed: string[] = [];

export const dayStart = () => new Date().setHours(0, 0, 0, 0);

async function hold(key: string): Promise<boolean> {
  const answer = Promise.withResolvers<boolean>();
  const closed = Promise.withResolvers<never>();
  void navigator.locks.request(key, { ifAvailable: true }, async (lock) => {
    answer.resolve(lock !== null);
    return lock ? await closed.promise : undefined;
  });
  return await answer.promise;
}

/**
 * Takes over the changes of tabs that are gone. An open tab holds a lock on its own, so its changes stay with it.
 */
export async function claim() {
  const keys = Object.keys(localStorage).filter((key) =>
    key.startsWith(UNSENT)
  );
  if (!("locks" in navigator)) {
    claimed = keys;
    return;
  }
  await hold(mine);
  const free = await Promise.all(keys.map(hold));
  claimed = keys.filter((_, n) => free[n] === true);
}

/** Gives each claimed text to `take`. Text it can't read is set aside, never deleted. */
export function restore(take: (text: string) => boolean) {
  const found = claimed.map((key) => [key, localStorage.getItem(key)] as const);
  claimed = [];
  for (const [key, text] of found) {
    if (text !== null && !take(text)) {
      localStorage.setItem(UNREADABLE + key, text);
    }
  }
  return () => {
    for (const [key] of found) {
      localStorage.removeItem(key);
    }
  };
}

/** Writes the unsent changes. Throws when the browser has no room or forbids it. */
export function keepUnsent(text: string) {
  if (text === unsent) {
    return;
  }
  if (text) {
    localStorage.setItem(mine, text);
  } else {
    localStorage.removeItem(mine);
  }
  unsent = text;
}

export function keepPage(text: string) {
  try {
    localStorage.setItem(PAGE, `${dayStart()}\n${text}`);
  } catch {
    localStorage.removeItem(PAGE);
  }
}

export function lastPage(): [text: string, isToday: boolean] | undefined {
  const saved = localStorage.getItem(PAGE);
  if (saved === null) {
    return undefined;
  }
  const end = saved.indexOf("\n");
  return [saved.slice(end + 1), saved.slice(0, end) === String(dayStart())];
}

export function forget() {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith("life.")) {
      localStorage.removeItem(key);
    }
  }
  unsent = "";
}
