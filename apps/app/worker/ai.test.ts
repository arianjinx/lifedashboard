import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";

import { openLocalDb } from "../local-db";
import { handleAi } from "./ai";
import type { Ai } from "./ai";

const NOW = Date.UTC(2026, 11, 23, 5);
const ME = "me@example.com";
const PARTNER = "partner@example.com";
const OWN_KEY = "sk-own-key-0123456789";

let local: Awaited<ReturnType<typeof openLocalDb>>;
let db: D1Database;
let server: ReturnType<typeof Bun.serve>;
let content = "";
let finish = "stop";
let allowed = true;
let seen: { key: string | null; body: string }[] = [];

beforeAll(async () => {
  local = await openLocalDb();
  ({ db } = local);
  server = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const key = request.headers.get("authorization");
      seen.push({ key, body: await request.text() });
      if (key === "Bearer sk-refused-0123456789") {
        return new Response("no", { status: 401 });
      }
      return Response.json({
        choices: [{ finish_reason: finish, message: { content } }],
      });
    },
  });
});
beforeEach(async () => {
  await db.prepare("DELETE FROM people").run();
  content = JSON.stringify({ items: [{ title: "Run", area: "do" }] });
  finish = "stop";
  allowed = true;
  seen = [];
});
afterAll(async () => {
  await server.stop(true);
  await local.close();
});

const call = async (
  path: string,
  body?: object,
  {
    owner = ME,
    now = NOW,
    ...over
  }: Partial<Ai> & {
    owner?: string;
    now?: number;
  } = {}
) => {
  const answer = await handleAi(
    new Request(`https://life.test/api/${path}`, {
      method: body ? "POST" : "GET",
      ...(body && { body: JSON.stringify(body) }),
    }),
    db,
    { email: owner, family: "home", others: [] },
    {
      key: "shared-key",
      secret: "secret-a",
      url: `http://localhost:${server.port}`,
      allow: async () => await Promise.resolve(allowed),
      ...over,
    },
    now
  );
  const text = await answer.text();
  return {
    status: answer.status,
    body: (text ? JSON.parse(text) : {}) as Record<string, unknown>,
  };
};
const status = async (answer: ReturnType<typeof call>) => {
  const { status: code } = await answer;
  return code;
};
const sort = async (over?: Parameters<typeof call>[2]) =>
  await call("sort", { text: "run" }, over);

test("goals belong to one person, and only the dump and that person's goals reach the AI", async () => {
  const goals = ["Ship the app", "Be healthier"];
  expect(await status(call("goals", { goals }))).toBe(204);
  const mine = await call("settings");
  expect(mine.body).toEqual({
    goals,
    notion: false,
    own_key: false,
    ready: true,
  });
  const hers = await call("settings", undefined, { owner: PARTNER });
  expect(hers.body.goals).toEqual([]);
  await sort({ owner: PARTNER });
  expect(seen[0]?.body).not.toContain("Ship the app");
  await sort();
  const { messages } = JSON.parse(seen[1]?.body ?? "") as {
    messages: { role: string; content: string }[];
  };
  expect(JSON.parse(messages[1]?.content ?? "")).toEqual({
    goals,
    text: "run",
  });
});

test("what the AI answers is checked field by field", async () => {
  await call("goals", { goals: ["Ship the app", "Be healthier"] });
  content = JSON.stringify({
    items: [
      {
        title: " Walk ",
        area: "routine",
        level: "easy",
        priority: "medium",
        goal: 2,
        family: true,
        notes: "After lunch",
      },
      {
        title: "Odd",
        area: "work",
        level: "huge",
        priority: "urgent",
        goal: 9,
        family: "yes",
        notes: 4,
      },
      {
        title: "Widget",
        area: "idea",
        level: "hard",
        priority: "high",
        goal: 1,
      },
      { title: "  " },
      null,
    ],
  });
  const { body } = await sort();
  expect(body.items).toEqual([
    {
      title: "Walk",
      area: "routine",
      level: "easy",
      priority: "medium",
      goal: "Be healthier",
      family: true,
      notes: "After lunch",
    },
    {
      title: "Odd",
      area: "do",
      level: "",
      priority: "open",
      goal: "",
      family: false,
      notes: "",
    },
    {
      title: "Widget",
      area: "idea",
      level: "",
      priority: "open",
      goal: "",
      family: false,
      notes: "",
    },
  ]);
});

test("a blank, broken or cut answer is an error the person can act on", async () => {
  for (const bad of ["", "not json", "[]", '{"items":[]}']) {
    content = bad;
    // oxlint-disable-next-line no-await-in-loop -- the answer above is for this request
    expect(await status(sort())).toBe(502);
  }
  const many = Array.from({ length: 41 }, () => ({ title: "Run" }));
  content = JSON.stringify({ items: many });
  expect(await status(sort())).toBe(413);
  finish = "length";
  expect(await status(sort())).toBe(413);
  expect(await status(call("sort", { text: " " }))).toBe(400);
  expect(await status(call("sort", { text: "a".repeat(10_001) }))).toBe(413);
});

test("a person's own key is stored sealed, used for them only, and never sent back", async () => {
  expect(await status(call("key", { key: OWN_KEY }))).toBe(204);
  const row = await db.prepare("SELECT * FROM people").first();
  expect(JSON.stringify(row)).not.toContain(OWN_KEY);
  const mine = await call("settings");
  expect(mine.body.own_key).toBe(true);
  expect(JSON.stringify(mine.body)).not.toContain("sk-");
  seen = [];
  await sort();
  await sort({ owner: PARTNER });
  expect(seen.map(({ key }) => key)).toEqual([
    `Bearer ${OWN_KEY}`,
    "Bearer shared-key",
  ]);
  expect(await status(sort({ secret: "secret-b" }))).toBe(503);
  await db
    .prepare("UPDATE people SET owner = ? WHERE owner = ?")
    .bind("moved@example.com", ME)
    .run();
  expect(await status(sort({ owner: "moved@example.com" }))).toBe(503);
  await call("key", { key: "" }, { owner: "moved@example.com" });
  expect(await status(sort({ owner: "moved@example.com" }))).toBe(200);
});

test("a key DeepSeek refuses is not saved", async () => {
  const refused = await call("key", { key: "sk-refused-0123456789" });
  expect(refused.status).toBe(400);
  expect(await status(call("key", { key: "short" }))).toBe(400);
  const { body } = await call("settings");
  expect(body.own_key).toBe(false);
});

test("sorting stops at the minute's limit and at the day's share, which starts again the next day", async () => {
  allowed = false;
  expect(await status(sort())).toBe(429);
  expect(seen).toEqual([]);
  allowed = true;
  await sort();
  await db.prepare("UPDATE people SET sorts = 99").run();
  expect(await status(sort())).toBe(200);
  expect(await status(sort())).toBe(429);
  expect(await status(sort({ owner: PARTNER }))).toBe(200);
  expect(await status(sort({ now: NOW + 86_400_000 }))).toBe(200);
  await call("key", { key: OWN_KEY });
  await db.prepare("UPDATE people SET sorts = 100").run();
  expect(await status(sort())).toBe(200);
});

test("goals that are too many, blank or not text are refused", async () => {
  for (const goals of [
    Array.from({ length: 6 }, () => "a"),
    [" "],
    [1],
    "a",
    ["a".repeat(201)],
  ]) {
    // oxlint-disable-next-line no-await-in-loop -- each try reads the same row
    expect(await status(call("goals", { goals }))).toBe(400);
  }
});
