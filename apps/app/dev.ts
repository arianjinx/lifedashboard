import path from "node:path";

import { FakeNotion } from "./fake-notion";
import { openLocalDb } from "./local-db";
import { SAMPLES } from "./samples";
import { DEEPSEEK, handleAi } from "./worker/ai";
import { handleItems, parseObject } from "./worker/items";
import { handleNotion } from "./worker/notion";
import type { Viewer } from "./worker/people";

const PEOPLE = [
  { email: "dev", name: "Sam" },
  { email: "partner", name: "Alex" },
];
const viewer = (email: string): Viewer => ({
  email,
  family: "home",
  others: PEOPLE.filter((person) => person.email !== email),
});

const dist = path.join(import.meta.dir, "dist");
const { db } = await openLocalDb();

async function fill(name: string) {
  const rows = SAMPLES[name === "family" ? "demo" : name] ?? [];
  const insert = db.prepare(
    "INSERT INTO items (id, owner, title, area, priority, notes, created) VALUES (?, 'dev', ?, ?, ?, ?, ?)"
  );
  await db.batch([
    db.prepare("DELETE FROM items"),
    ...rows.map(([title, area, priority, notes = ""], i) =>
      insert.bind(`sample-${i}`, title, area, priority, notes, i)
    ),
  ]);
  if (name !== "family") {
    return;
  }
  const share = db.prepare(
    "INSERT INTO items (id, owner, title, area, priority, created, family, whom) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  );
  await db.batch([
    share.bind(
      "family-1",
      "dev",
      "Plan the weekend trip",
      "do",
      "medium",
      100,
      "home",
      null
    ),
    share.bind(
      "family-2",
      "partner",
      "Buy a birthday gift for Grandma",
      "buy",
      "medium",
      101,
      "home",
      "dev"
    ),
    share.bind(
      "family-3",
      "dev",
      "Pick up the parcel",
      "do",
      "low",
      102,
      "home",
      "partner"
    ),
    share.bind(
      "family-4",
      "partner",
      "Private to Alex",
      "do",
      "low",
      103,
      null,
      null
    ),
  ]);
}
await fill(process.env.EMPTY ? "empty" : "demo");

const AI = new Set(["/api/settings", "/api/goals", "/api/key", "/api/sort"]);
const ai = {
  allow: async () => await Promise.resolve(true),
  key: process.env.DEEPSEEK_API_KEY ?? "none",
  secret: "dev",
  url: DEEPSEEK,
};

let fakeNotion = new FakeNotion();

async function resetNotion() {
  fakeNotion = new FakeNotion();
  fakeNotion.add(1, "Buy rice and dish soap", {
    Type: "🛒 Buy",
    Notes: "The big bag",
    Status: "Open",
  });
  fakeNotion.add(1, "Walk after lunch", {
    Type: "🔁 Routine",
    Priority: "High",
  });
  fakeNotion.add(1, "Renew the library card", {
    Type: "✅ Do",
    Status: "Done",
  });
  fakeNotion.add(2, "Monday", {}, "A calm day. I finished early.");
  await db.prepare("DELETE FROM notion_links").run();
}
await resetNotion();

const notion = {
  allow: ai.allow,
  secret: "dev",
  url: `http://localhost:${Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: async (request) => await fakeNotion.fetch(request) }).port}`,
};

async function fakeSort(request: Request) {
  const body = parseObject(await request.text());
  const items = String(typeof body === "string" ? body : body.text)
    .split(/[\n,]+/u)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((title, n) => ({
      area: title.startsWith("buy") ? "buy" : "do",
      family: n === 1,
      goal: n === 0 ? "Launch my app" : "",
      level: "easy",
      notes: "",
      priority: n === 0 ? "high" : "low",
      title,
    }));
  return Response.json({ items });
}

let forced = 0;
let who = "dev";
const server = Bun.serve({
  port: Number(process.env.PORT ?? 4300),
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/dev/answer") {
      forced = Number(await request.text());
      return new Response(null, { status: 204 });
    }
    if (pathname === "/dev/who") {
      who = await request.text();
      return new Response(null, { status: 204 });
    }
    if (pathname === "/dev/data") {
      await fill(await request.text());
      await resetNotion();
      return new Response(null, { status: 204 });
    }
    if (pathname === "/cdn-cgi/access/logout") {
      forced = 401;
      return Response.redirect("/", 302);
    }
    if (pathname === "/api/sign-in") {
      forced = 0;
      return Response.redirect("/", 302);
    }
    if (pathname.startsWith("/api/")) {
      if (forced) {
        return new Response(null, { status: forced });
      }
      if (pathname === "/api/sort" && ai.key === "none") {
        return await fakeSort(request);
      }
      if (pathname.startsWith("/api/notion")) {
        return await handleNotion(request, db, who, notion, Date.now());
      }
      return AI.has(pathname)
        ? await handleAi(request, db, viewer(who), ai, Date.now())
        : await handleItems(request, db, viewer(who), Date.now());
    }
    const file = Bun.file(
      path.join(dist, pathname === "/" ? "index.html" : pathname)
    );
    return (await file.exists())
      ? new Response(file)
      : new Response("Not found", { status: 404 });
  },
});
console.log(`dev: http://localhost:${server.port}`);
