import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";

import { FakeNotion } from "../fake-notion";
import { openLocalDb } from "../local-db";
import { handleItems } from "./items";
import { handleNotion } from "./notion";

const NOW = Date.UTC(2026, 11, 23, 5);
const ME = "me@example.com";
const PARTNER = "partner@example.com";
const INBOX = "00000000-0000-4000-8000-000000000001";
const DAILY = "00000000-0000-4000-8000-000000000002";
const FOCUS = "00000000-0000-4000-8000-000000000003";
const TOKEN = "good-token-0123456789";

let local: Awaited<ReturnType<typeof openLocalDb>>;
let db: D1Database;
let fake: FakeNotion;
let server: ReturnType<typeof Bun.serve>;
let clock = NOW;

beforeAll(async () => {
  local = await openLocalDb();
  ({ db } = local);
  server = Bun.serve({
    port: 0,
    fetch: async (request) => await fake.fetch(request),
  });
});
beforeEach(async () => {
  await db.batch(
    ["items", "people", "notion_links"].map((name) =>
      db.prepare(`DELETE FROM ${name}`)
    )
  );
  fake = new FakeNotion();
  await call("connect", { token: TOKEN });
});
afterAll(async () => {
  await server.stop(true);
  await local.close();
});

async function call(path: string, body?: object, owner = ME) {
  clock += 1000;
  const answer = await handleNotion(
    new Request(`https://life.test/api/notion${path && `/${path}`}`, {
      method: body ? "POST" : "GET",
      ...(body && { body: JSON.stringify(body) }),
    }),
    db,
    owner,
    {
      allow: async () => await Promise.resolve(true),
      secret: "secret-a",
      url: `http://localhost:${server.port}`,
    },
    clock
  );
  const text = await answer.text();
  const parsed = (text ? JSON.parse(text) : {}) as Record<string, unknown>;
  return { body: parsed, status: answer.status };
}

async function move(
  way: "in" | "out",
  { apply = true, area = "do", owner = ME, source = INBOX } = {}
) {
  const total = { changed: 0, left: 0, new: 0, steps: 0 };
  let cursor = "";
  do {
    // oxlint-disable-next-line no-await-in-loop -- each step starts where the last one ended
    const { body, status } = await call(
      way,
      { apply, area, cursor, source },
      owner
    );
    expect(status).toBe(200);
    total.changed += Number(body.changed);
    total.left += Number(body.left);
    total.new += Number(body.new);
    total.steps += 1;
    cursor = String(body.next);
  } while (cursor !== "" && total.steps < 50);
  return total;
}

const statusOf = async (answer: ReturnType<typeof call>) => {
  const { status } = await answer;
  return status;
};
const api = async (method: string, path: string, body: object, owner = ME) => {
  const answer = await handleItems(
    new Request(`https://life.test/api/items${path}`, {
      method,
      body: JSON.stringify(body),
    }),
    db,
    { email: owner, family: "home", others: [] },
    NOW
  );
  expect(answer.status).toBe(204);
};
const add = async (id: string, title: string, over = {}, owner = ME) => {
  await api(
    "POST",
    "",
    { id, title, area: "do", priority: "open", ...over },
    owner
  );
};
const items = async (owner = ME) => {
  const { results } = await db
    .prepare(
      "SELECT title, notes, area, priority, level, cleared IS NOT NULL AS done, family FROM items WHERE owner = ? AND deleted IS NULL ORDER BY created, id"
    )
    .bind(owner)
    .all();
  return results;
};
const at = (n: number) => fake.pages[n]?.properties ?? {};

test("a look changes nothing, and bringing in twice makes no copies", async () => {
  fake.add(1, "Rice", {
    Type: "🛒 Buy",
    Priority: "High",
    Notes: "5 kg",
    Status: "Doing",
  });
  fake.add(
    1,
    "Walk",
    { Type: "🔁 Routine", Status: "Done" },
    "Around the park\n\nEvery day"
  );
  fake.add(1, "");
  expect(await move("in", { apply: false })).toEqual({
    changed: 0,
    left: 0,
    new: 2,
    steps: 1,
  });
  expect(await items()).toEqual([]);
  expect(await move("in")).toMatchObject({ new: 2 });
  expect(await items()).toEqual([
    {
      title: "Rice",
      notes: "5 kg",
      area: "buy",
      priority: "high",
      level: null,
      done: 0,
      family: null,
    },
    {
      title: "Walk",
      notes: "Around the park\n\nEvery day",
      area: "routine",
      priority: "open",
      level: null,
      done: 1,
      family: null,
    },
  ]);
  expect(await move("in")).toMatchObject({ changed: 0, left: 0, new: 0 });
  expect(await move("out", { apply: false })).toMatchObject({
    changed: 0,
    new: 0,
  });
});

test("an edit goes to the other side, and one made on both sides is left alone", async () => {
  for (const name of ["Rice", "Soap", "Milk"]) {
    fake.add(1, name, { Type: "🛒 Buy", Status: "Doing", Notes: "x" });
  }
  await move("in");
  const ids = await db
    .prepare("SELECT id, title FROM items")
    .all<{ id: string; title: string }>();
  const idOf = (title: string) =>
    `/${ids.results.find((row) => row.title === title)?.id}`;
  await api("PATCH", idOf("Rice"), { priority: "high" });
  await api("PATCH", idOf("Soap"), { notes: "mine" });
  await api("PATCH", idOf("Milk"), { priority: "low" });
  at(0).Notes = {
    type: "rich_text",
    rich_text: [{ text: { content: "10 kg" } }],
  };
  at(1).Notes = {
    type: "rich_text",
    rich_text: [{ text: { content: "theirs" } }],
  };
  at(2).Priority = { type: "select", select: { name: "Low" } };
  expect(await move("in")).toMatchObject({ changed: 1, left: 1, new: 0 });
  expect(await move("out")).toMatchObject({ left: 1, new: 0 });
  expect(at(0)).toMatchObject({
    Priority: { select: { name: "High" } },
    Status: { select: { name: "Doing" } },
  });
  const [rice, soap] = await items();
  expect(rice).toMatchObject({ notes: "10 kg", priority: "high" });
  expect(soap).toMatchObject({ notes: "mine" });
  expect(JSON.stringify(at(1).Notes)).toContain("theirs");
  expect(await move("in", { apply: false })).toMatchObject({
    changed: 0,
    left: 1,
  });
});

test("sending twice makes no copies, also when Notion saved a page but its answer was lost", async () => {
  fake.add(1, "Rice", { Type: "🛒 Buy" });
  await add("item-rice", "Rice", { area: "buy", priority: "high" });
  await add("item-long", "Think", {
    area: "journal",
    notes: `${"a".repeat(1999)}😀${"b".repeat(3000)}`,
  });
  await add("item-lost", "Lost", { level: "hard" });
  fake.fault = { after: true, on: "POST pages", status: 503, times: 1 };
  expect(await statusOf(call("out", { apply: true, source: INBOX }))).toBe(502);
  await move("out");
  expect(await move("out")).toMatchObject({ changed: 0, left: 0, new: 0 });
  expect(fake.pages.length).toBe(3);
  expect(at(0)).toMatchObject({ Priority: { select: { name: "High" } } });
  expect(await move("in")).toMatchObject({ changed: 0, new: 0 });
  const all = await items();
  expect(all.map(({ notes }) => String(notes).length)).toContain(5001);
});

test("what was deleted on one side is not made again, and nothing is deleted on the other", async () => {
  fake.add(1, "Rice", { Type: "🛒 Buy", Notes: "x" });
  fake.add(1, "Soap", { Type: "🛒 Buy", Notes: "x" });
  await move("in");
  await db.prepare("UPDATE items SET deleted = 1 WHERE title = 'Rice'").run();
  expect(await move("in")).toMatchObject({ changed: 0, new: 0 });
  await db.prepare("DELETE FROM items WHERE title = 'Rice'").run();
  expect(await move("in")).toMatchObject({ changed: 0, new: 0 });
  await db.prepare("UPDATE items SET priority = 'high'").run();
  if (fake.pages[1]) {
    fake.pages[1].in_trash = true;
  }
  expect(await move("out")).toMatchObject({ changed: 0, left: 1, new: 0 });
  expect(fake.pages.length).toBe(2);
  expect(await items()).toHaveLength(1);
});

test("one person's items, links and token never reach another", async () => {
  await add("item-mine", "Mine");
  await add("item-hers", "Hers", { shared: true }, PARTNER);
  expect(await statusOf(call("", undefined, PARTNER))).toBe(409);
  await call("connect", { token: "her-own-token-0123456789" }, PARTNER);
  await move("out");
  expect(
    fake.pages.map(({ properties }) => JSON.stringify(properties)).join("")
  ).not.toContain("Hers");
  await move("in", { owner: PARTNER });
  const hers = await items(PARTNER);
  expect(hers.map(({ title }) => title)).toEqual(["Mine", "Hers"]);
  expect(await items()).toHaveLength(1);
  const stored = await db.prepare("SELECT * FROM people").all();
  expect(JSON.stringify(stored.results)).not.toContain("token-0123");
  await call("connect", { token: "" });
  expect(await statusOf(call(""))).toBe(409);
  expect(await statusOf(call("", undefined, PARTNER))).toBe(200);
});

test("other databases work by the values their columns take", async () => {
  fake.add(3, "Write", { Status: "Doing" });
  fake.add(3, "Ship", { Status: "Shipped" });
  fake.add(2, "Monday", {}, "A calm day.");
  const { body } = await call("");
  const [first, ...others] = body.sources as {
    area: string;
    missing: string[];
    name: string;
  }[];
  expect(first).toMatchObject({
    area: "",
    missing: ["level"],
    name: "Inbox",
  });
  expect(others.find(({ name }) => name === "Diary")?.area).toBe("journal");
  await move("in", { source: FOCUS });
  await move("in", { area: "journal", source: DAILY });
  const all = await items();
  expect(
    all.map(({ area, done, notes, title }) => [title, area, done, notes])
  ).toEqual([
    ["Write", "do", 0, ""],
    ["Ship", "do", 1, ""],
    ["Monday", "journal", 0, "A calm day."],
  ]);
  await db.prepare("UPDATE items SET cleared = 1 WHERE title = 'Write'").run();
  expect(await move("out", { source: FOCUS })).toMatchObject({
    changed: 1,
    new: 1,
  });
  expect(at(0)).toMatchObject({ Status: { status: { name: "Shipped" } } });
  expect(fake.pages.at(-1)?.text).toBe("A calm day.");
});

test("a new database takes every field there and back", async () => {
  await add("item-full", "Don't smoke", {
    area: "dont",
    level: "hard",
    notes: "Ever",
    priority: "medium",
  });
  const { body } = await call("new", {});
  const source = String(body.id);
  expect(await move("out", { source })).toMatchObject({ new: 1 });
  await call("connect", { token: "her-own-token-0123456789" }, PARTNER);
  await move("in", { owner: PARTNER, source });
  expect(await items(PARTNER)).toEqual(await items());
});

test("many pages come in small steps, and a limit from Notion loses nothing", async () => {
  for (let n = 0; n < 130; n += 1) {
    fake.add(1, `Item ${n}`, n % 2 === 0 ? { Notes: "x" } : {});
  }
  fake.fault = { on: "GET pages", status: 429, times: 1, wait: 0.05 };
  expect(await move("in")).toMatchObject({ new: 130 });
  expect(await items()).toHaveLength(130);
  await add("item-more", "More");
  fake.fault = { on: "POST pages", status: 429, times: 9 };
  expect(await statusOf(call("out", { apply: true, source: INBOX }))).toBe(503);
  fake.fault = null;
  expect(await move("out")).toMatchObject({ new: 1 });
});

test("only a token Notion accepts is saved, and odd requests are refused", async () => {
  expect(
    await statusOf(call("connect", { token: "refused-token-000000" }))
  ).toBe(400);
  expect(await statusOf(call("connect", { token: "short" }))).toBe(400);
  expect(await statusOf(call("in", { apply: true, source: "../users" }))).toBe(
    400
  );
  expect(
    await statusOf(call("in", { apply: true, cursor: "x", source: INBOX }))
  ).toBe(400);
  await db
    .prepare("UPDATE people SET notion_until = ?")
    .bind(clock + 9000)
    .run();
  expect(await statusOf(call("out", { apply: true, source: INBOX }))).toBe(409);
});
