import { recordOf } from "./items";

const VERSION = "2026-12-01";
const WORK_MS = 6000;
const STOP_MS = 12_500;

export type Api = ReturnType<typeof apiOf>;

export class NotionError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`Notion answered ${status}`);
    this.name = "NotionError";
    this.status = status;
  }
}

const wait = async (ms: number) => {
  // oxlint-disable-next-line promise/avoid-new -- a timer has no promise of its own
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
};

/** Calls Notion as one person. Every call ends in time for the app, which waits 15 seconds. */
export function apiOf(url: string, token: string) {
  const start = Date.now();
  const left = () => start + STOP_MS - Date.now();
  const send = async (
    method: string,
    path: string,
    body?: object
  ): Promise<Record<string, unknown>> => {
    const answer = await fetch(`${url}/v1/${path}`, {
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "notion-version": VERSION,
      },
      method,
      signal: AbortSignal.timeout(Math.max(left(), 1)),
      ...(body && { body: JSON.stringify(body) }),
    });
    if (answer.ok) {
      return recordOf(await answer.json());
    }
    const pause = Number(answer.headers.get("retry-after")) * 1000;
    if ([429, 529].includes(answer.status) && pause > 0 && pause < left() / 2) {
      await wait(pause);
      return await send(method, path, body);
    }
    throw new NotionError(answer.status);
  };
  return { hasTime: () => Date.now() < start + WORK_MS, send };
}
