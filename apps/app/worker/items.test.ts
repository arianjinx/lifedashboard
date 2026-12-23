import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";

import { openLocalDb } from "../local-db";
import { handleItems } from "./items";
import type { Viewer } from "./people";

const NOW = Date.UTC(2026, 11, 23, 5);
const MIDNIGHT = Date.UTC(2026, 11, 22, 17);
const ME = "me@example.com";
const OTHER = "other@example.com";
const WALK = {
  id: "device-a-1",
  title: "20-minute walk",
  notes: "Around the park\nbefore work",
  area: "routine",
  priority: "low",
  position: 5000,
  by: "",
  shared: false,
  whom: "",
  level: "easy",
};
const PARTNER = "partner@example.com";
const NAMES: Record<string, string> = { [ME]: "Me", [PARTNER]: "Partner" };

const viewerOf = (email: string): Viewer => ({
  email,
  family: email in NAMES ? "home" : null,
  others: Object.entries(NAMES)
    .filter(([other]) => email in NAMES && other !== email)
    .map(([other, name]) => ({ email: other, name })),
});

let local: Awaited<ReturnType<typeof openLocalDb>>;
let db: D1Database;

beforeAll(async () => {
  local = await openLocalDb();
  ({ db } = local);
});
beforeEach(async () => await db.prepare("DELETE FROM items").run());
afterAll(async () => {
  await local.close();
});

const call = async (
  method: string,
  path: string,
  {
    body,
    owner = ME,
    now = NOW,
  }: { body?: unknown; owner?: string; now?: number } = {}
) =>
  await handleItems(
    new Request(`https://life.test${path}`, {
      method,
      headers: { "x-day-start": String(MIDNIGHT + (now - NOW)) },
      ...(body !== undefined && {
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
    }),
    db,
    viewerOf(owner),
    now
  );
const status = async (answer: Promise<Response>) => {
  const { status: code } = await answer;
  return code;
};
const change = async (
  body: unknown,
  options: { owner?: string; now?: number } = {}
) => await status(call("PATCH", `/api/items/${WALK.id}`, { body, ...options }));
const page = async (owner = ME) => {
  const answer = await call("GET", "/api/items", { owner });
  const {
    account,
    trash: _,
    others: __,
    ...lists
  } = (await answer.json()) as {
    items: (typeof WALK)[];
    done: (typeof WALK)[];
    trash: (typeof WALK)[];
    cleared_today: number;
    account: string;
    others: unknown;
  };
  expect(account).toBe(owner);
  return lists;
};

test("an added item is listed once, even when the request is sent twice", async () => {
  expect(await status(call("POST", "/api/items", { body: WALK }))).toBe(204);
  expect(await status(call("POST", "/api/items", { body: WALK }))).toBe(204);
  expect(await page()).toEqual({
    items: [WALK],
    done: [],
    cleared_today: 0,
  });
});

test("a cleared item leaves the list and counts once for today", async () => {
  await call("POST", "/api/items", { body: WALK });
  const done = `/api/items/${WALK.id}/done`;
  expect(await status(call("POST", done))).toBe(204);
  expect(await status(call("POST", done, { now: NOW + 1000 }))).toBe(204);
  expect(await page()).toEqual({
    items: [],
    done: [WALK],
    cleared_today: 1,
  });
});

test("an item cleared before midnight does not count for today", async () => {
  await call("POST", "/api/items", { body: WALK });
  await call("POST", `/api/items/${WALK.id}/done`, { now: MIDNIGHT - 1 });
  expect(await page()).toEqual({
    items: [],
    done: [WALK],
    cleared_today: 0,
  });
});

test("a cleared item stays cleared when its add is sent again", async () => {
  await call("POST", "/api/items", { body: WALK });
  await call("POST", `/api/items/${WALK.id}/done`);
  await call("POST", "/api/items", { body: WALK });
  expect(await page()).toEqual({
    items: [],
    done: [WALK],
    cleared_today: 1,
  });
});

test("one person never reads, clears or overwrites another's items", async () => {
  await call("POST", "/api/items", { body: WALK });
  expect(await page(OTHER)).toEqual({
    items: [],
    done: [],
    cleared_today: 0,
  });
  const done = `/api/items/${WALK.id}/done`;
  expect(await status(call("POST", done, { owner: OTHER }))).toBe(404);
  expect(await change({ title: "Mine" }, { owner: OTHER })).toBe(404);
  const taken = await call("POST", "/api/items", {
    body: { ...WALK, title: "Mine" },
    owner: OTHER,
  });
  expect(taken.status).toBe(409);
  expect(await page()).toEqual({
    items: [WALK],
    done: [],
    cleared_today: 0,
  });
});

test.each([
  ["not JSON", "{"],
  ["a list", []],
  ["a short id", { ...WALK, id: "a" }],
  ["a blank title", { ...WALK, title: "  " }],
  ["long notes", { ...WALK, notes: "a".repeat(10_001) }],
  ["a long title", { ...WALK, title: "a".repeat(501) }],
  ["an unknown area", { ...WALK, area: "Do" }],
  ["an unknown level", { ...WALK, level: "huge" }],
  ["an unknown priority", { ...WALK, priority: "urgent" }],
  ["a missing area", { ...WALK, area: undefined }],
  ["a position that is not a number", { ...WALK, position: "1" }],
])("%s is refused", async (_, body) => {
  expect(await status(call("POST", "/api/items", { body }))).toBe(400);
  expect(await page()).toEqual({
    items: [],
    done: [],
    cleared_today: 0,
  });
});

test("a change sets only the fields it names", async () => {
  await call("POST", "/api/items", { body: WALK });
  expect(await change({ title: " Run ", area: null })).toBe(204);
  expect(await change({ area: "do", position: 1.5 })).toBe(204);
  const { items } = await page();
  expect(items).toEqual([{ ...WALK, title: "Run", area: "do", position: 1.5 }]);
  expect(await change({ level: "" })).toBe(204);
  const after = await page();
  expect(after.items[0]?.level).toBe("");
});

test("an edit over a title that changed elsewhere is refused, and sending one twice is not", async () => {
  await call("POST", "/api/items", { body: WALK });
  const mine = { title: "Run", was_title: WALK.title };
  expect(await change(mine)).toBe(204);
  expect(await change(mine)).toBe(204);
  expect(await change({ title: "Swim", was_title: WALK.title })).toBe(409);
  const { items } = await page();
  expect(items).toEqual([{ ...WALK, title: "Run" }]);
  expect(await change({ was_title: "Run" })).toBe(400);
  expect(await change({ notes: "New", was_notes: WALK.notes })).toBe(204);
  expect(await change({ notes: "Other", was_notes: WALK.notes })).toBe(409);
  expect(await change({ title: "Walk" })).toBe(204);
  const after = await page();
  expect(after.items).toEqual([{ ...WALK, title: "Walk", notes: "New" }]);
});

test("a done item can be opened again, and a deleted one brought back", async () => {
  await call("POST", "/api/items", { body: WALK });
  expect(await change({ state: "done" })).toBe(204);
  expect(await change({ state: "open" })).toBe(204);
  expect(await page()).toEqual({
    items: [WALK],
    done: [],
    cleared_today: 0,
  });
  expect(await change({ state: "deleted" })).toBe(204);
  expect(await page()).toEqual({
    items: [],
    done: [],
    cleared_today: 0,
  });
  await call("POST", "/api/items", { body: WALK });
  expect(await page()).toEqual({
    items: [],
    done: [],
    cleared_today: 0,
  });
  expect(await change({ state: "open" })).toBe(204);
  expect(await page()).toEqual({
    items: [WALK],
    done: [],
    cleared_today: 0,
  });
});

const trash = async (owner = ME, now = NOW) => {
  const answer = await call("GET", "/api/items", { owner, now });
  const lists = (await answer.json()) as { trash: { id: string }[] };
  return lists.trash.map(({ id }) => id);
};
const purge = async (id: string, owner = ME) =>
  await status(call("DELETE", `/api/items/${id}`, { owner }));

test("the trash lists deleted items, newest first, and only their owner sees them", async () => {
  await call("POST", "/api/items", { body: WALK });
  await call("POST", "/api/items", { body: { ...WALK, id: "device-a-2" } });
  await change({ state: "deleted" });
  await call("PATCH", "/api/items/device-a-2", {
    body: { state: "deleted" },
    now: NOW + 1,
  });
  expect(await trash()).toEqual(["device-a-2", WALK.id]);
  expect(await trash(OTHER)).toEqual([]);
  expect(await trash(ME, NOW + 30 * 86_400_000 + 1)).toEqual(["device-a-2"]);
});

test("only a deleted item of one's own can be deleted for good, and twice is fine", async () => {
  await call("POST", "/api/items", { body: WALK });
  expect(await purge(WALK.id)).toBe(409);
  await change({ state: "deleted" });
  await purge(WALK.id, OTHER);
  expect(await trash()).toEqual([WALK.id]);
  expect(await purge(WALK.id)).toBe(204);
  expect(await purge(WALK.id)).toBe(204);
  expect(await trash()).toEqual([]);
  expect(await change({ state: "open" })).toBe(404);
});

test("a deleted item is gone for good after 30 days", async () => {
  await call("POST", "/api/items", { body: WALK });
  await call("POST", "/api/items", { body: { ...WALK, id: "device-a-2" } });
  await change({ state: "deleted" });
  const later = NOW + 31 * 86_400_000;
  await call("PATCH", "/api/items/device-a-2", {
    body: { priority: "high" },
    now: later,
  });
  expect(await change({ state: "open" })).toBe(404);
});

test("items are listed by position, and one without a position by when it was added", async () => {
  const add = async (id: string, position?: number, now = NOW) =>
    await call("POST", "/api/items", { body: { ...WALK, id, position }, now });
  await add("device-a-3", NOW + 10);
  await add("device-a-4");
  await add("device-a-5", 1);
  const { items } = await page();
  expect(items.map(({ id }) => id)).toEqual([
    "device-a-5",
    "device-a-4",
    "device-a-3",
  ]);
});

test.each([
  ["not JSON", "{"],
  ["a blank title", { title: " " }],
  ["an unknown state", { state: "gone" }],
  ["an unknown area", { area: "Do" }],
])("a change with %s is refused", async (_, body) => {
  await call("POST", "/api/items", { body: WALK });
  expect(await change(body)).toBe(400);
  expect(await page()).toEqual({
    items: [WALK],
    done: [],
    cleared_today: 0,
  });
});

const SHARED = { ...WALK, id: "device-a-9", shared: true };
const asPartner = { owner: PARTNER };
const patch = async (id: string, body: unknown, owner = ME) =>
  await status(call("PATCH", `/api/items/${id}`, { body, owner }));

test("a private item, its notes and its trash never reach anyone else, in any answer", async () => {
  await call("POST", "/api/items", { body: { ...WALK, notes: "secret-open" } });
  await call("POST", "/api/items", {
    body: { ...WALK, id: "device-a-2", title: "secret-done" },
  });
  await patch("device-a-2", { state: "done" });
  await call("POST", "/api/items", {
    body: { ...SHARED, title: "secret-trash" },
  });
  await patch(SHARED.id, { state: "deleted" });
  for (const owner of [PARTNER, OTHER]) {
    // oxlint-disable-next-line no-await-in-loop -- each person reads after the one before
    const answer = await call("GET", "/api/items", { owner });
    // oxlint-disable-next-line no-await-in-loop -- each person reads after the one before
    const text = await answer.text();
    expect(text).not.toContain("secret");
    expect(text).toContain('"cleared_today":0');
  }
});

test("someone in the family can do nothing to a private item or to one in the trash", async () => {
  await call("POST", "/api/items", { body: WALK });
  await call("POST", "/api/items", { body: SHARED });
  await patch(SHARED.id, { state: "deleted" });
  const tries = [
    { title: "Mine" },
    { notes: "Mine" },
    { state: "done" },
    { state: "open" },
    { state: "deleted" },
    { shared: true },
    { whom: PARTNER },
  ];
  const codes = await Promise.all(
    [WALK.id, SHARED.id].flatMap((id) =>
      tries.map(async (body) => await patch(id, body, PARTNER))
    )
  );
  expect(new Set(codes)).toEqual(new Set([404]));
  await purge(SHARED.id, PARTNER);
  expect(await trash()).toEqual([SHARED.id]);
  const { items } = await page();
  expect(items).toEqual([WALK]);
});

test("a shared item is on both lists, and either person can edit it and mark it done", async () => {
  await call("POST", "/api/items", { body: { ...SHARED, whom: PARTNER } });
  const hers = await page(PARTNER);
  expect(hers.items).toEqual([{ ...SHARED, by: ME, whom: PARTNER }]);
  expect(await patch(SHARED.id, { title: "Run" }, PARTNER)).toBe(204);
  expect(await patch(SHARED.id, { whom: "" }, PARTNER)).toBe(204);
  expect(await patch(SHARED.id, { state: "done" }, PARTNER)).toBe(204);
  expect(await page()).toEqual({
    items: [],
    done: [{ ...SHARED, title: "Run" }],
    cleared_today: 1,
  });
  expect(await page(OTHER)).toEqual({ items: [], done: [], cleared_today: 0 });
});

test("only the person who added a shared item can make it private or delete it", async () => {
  await call("POST", "/api/items", { body: { ...SHARED, whom: ME } });
  expect(await patch(SHARED.id, { shared: false }, PARTNER)).toBe(409);
  expect(await patch(SHARED.id, { state: "deleted" }, PARTNER)).toBe(409);
  expect(await purge(SHARED.id, PARTNER)).toBe(204);
  expect(await patch(SHARED.id, { shared: false })).toBe(204);
  const { items } = await page();
  expect(items).toEqual([{ ...SHARED, shared: false }]);
  expect(await page(PARTNER)).toEqual({
    items: [],
    done: [],
    cleared_today: 0,
  });
  expect(await patch(SHARED.id, { title: "Mine" }, PARTNER)).toBe(404);
});

test("nobody outside a family can share, and an item is only for someone in it", async () => {
  const outside = await call("POST", "/api/items", {
    body: SHARED,
    owner: OTHER,
  });
  expect(outside.status).toBe(400);
  await call("POST", "/api/items", { body: WALK, ...asPartner });
  expect(await patch(WALK.id, { shared: true, whom: OTHER }, PARTNER)).toBe(
    400
  );
  expect(await patch(WALK.id, { whom: ME }, PARTNER)).toBe(204);
  const { items } = await page(PARTNER);
  expect(items).toEqual([WALK]);
});
