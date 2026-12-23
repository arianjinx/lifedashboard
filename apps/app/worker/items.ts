import type { Viewer } from "./people";

export const AREAS = [
  "do",
  "buy",
  "routine",
  "dont",
  "idea",
  "journal",
] as const;
export const PRIORITIES = ["open", "low", "medium", "high"] as const;
export const LEVELS = ["", "easy", "normal", "hard"] as const;
const STATES = ["open", "done", "deleted"] as const;
const ID = /^[A-Za-z0-9-]{8,64}$/u;
export const MAX_TITLE = 500;
export const MAX_NOTES = 10_000;
const MAX_BODY = 131_072;
const DAY_MS = 86_400_000;
const DONE_SHOWN = 100;
const TRASH_SHOWN = 500;
const KEEP_DELETED_MS = 30 * DAY_MS;

type Area = (typeof AREAS)[number];
type Priority = (typeof PRIORITIES)[number];
type Level = (typeof LEVELS)[number];
interface NewItem {
  id: string;
  title: string;
  notes: string;
  area: Area;
  priority: Priority;
  level: Level;
  position: number | null;
  shared: boolean;
  whom: string | null;
}
interface Change {
  title: string | null;
  was_title: string | null;
  notes: string | null;
  was_notes: string | null;
  area: Area | null;
  priority: Priority | null;
  level: Level | null;
  position: number | null;
  state: (typeof STATES)[number] | null;
  shared: boolean | null;
  whom: string | null;
}
interface Row {
  owner: string;
  family: string | null;
  whom: string | null;
}

const COLUMNS =
  "id, title, notes, area, priority, coalesce(position, created) AS position, owner, family, whom, coalesce(level, '') AS level";
const VISIBLE = "(owner = ?1 OR (family = ?2 AND deleted IS NULL))";
const NO_CHANGE: Change = {
  title: null,
  was_title: null,
  notes: null,
  was_notes: null,
  area: null,
  priority: null,
  level: null,
  position: null,
  state: null,
  shared: null,
  whom: null,
};

export const fail = (
  status: number,
  error: string,
  headers: HeadersInit = {}
) => Response.json({ error }, { status, headers });

export const isOneOf = <T extends string>(
  values: readonly T[],
  value: unknown
): value is T => (values as readonly unknown[]).includes(value);

export const recordOf = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? { ...value } : {};

export async function handleItems(
  request: Request,
  db: D1Database,
  viewer: Viewer,
  now: number
): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === "/api/items") {
    if (request.method === "GET") {
      return await list(request, db, viewer, now);
    }
    if (request.method === "POST") {
      return await add(request, db, viewer, now);
    }
    return fail(405, "Use GET or POST.", { allow: "GET, POST" });
  }
  const { id, done } =
    /^\/api\/items\/(?<id>[^/]+)(?<done>\/done)?$/u.exec(pathname)?.groups ??
    {};
  if (id === undefined || !ID.test(id)) {
    return fail(404, "No such address.");
  }
  if (request.method === "DELETE" && !done) {
    return await purge(db, viewer.email, id);
  }
  if (request.method !== (done ? "POST" : "PATCH")) {
    const allow = done ? "POST" : "PATCH, DELETE";
    return fail(405, `Use ${allow}.`, { allow });
  }
  const change = done
    ? { ...NO_CHANGE, state: "done" as const }
    : parseChange(await request.text(), viewer);
  return typeof change === "string"
    ? fail(400, change)
    : await update(db, viewer, id, change, now);
}

async function list(
  request: Request,
  db: D1Database,
  viewer: Viewer,
  now: number
): Promise<Response> {
  const dayStart = Number(request.headers.get("x-day-start"));
  if (
    !Number.isSafeInteger(dayStart) ||
    dayStart > now + DAY_MS ||
    dayStart < now - 2 * DAY_MS
  ) {
    return fail(400, "x-day-start must be today's midnight in milliseconds.");
  }
  const { email, family, others } = viewer;
  const [open, cleared, done, trash] = await db.batch<Row & { count: number }>([
    db
      .prepare(
        `SELECT ${COLUMNS} FROM items WHERE ${VISIBLE} AND cleared IS NULL AND deleted IS NULL ORDER BY 6, id`
      )
      .bind(email, family),
    db
      .prepare(
        `SELECT count(*) AS count FROM items WHERE ${VISIBLE} AND cleared >= ?3 AND deleted IS NULL`
      )
      .bind(email, family, dayStart),
    db
      .prepare(
        `SELECT ${COLUMNS} FROM items WHERE ${VISIBLE} AND cleared IS NOT NULL AND deleted IS NULL ORDER BY cleared DESC, id LIMIT ${DONE_SHOWN}`
      )
      .bind(email, family),
    db
      .prepare(
        `SELECT ${COLUMNS} FROM items WHERE owner = ? AND deleted >= ? ORDER BY deleted DESC, id LIMIT ${TRASH_SHOWN}`
      )
      .bind(email, now - KEEP_DELETED_MS),
  ]);
  const shown = (rows: Row[] = []) =>
    rows.map(({ owner, family: home, whom, ...item }) => ({
      ...item,
      by: owner === email ? "" : owner,
      shared: home !== null,
      whom: whom ?? "",
    }));
  return Response.json(
    {
      items: shown(open?.results),
      done: shown(done?.results),
      trash: shown(trash?.results),
      cleared_today: cleared?.results[0]?.count ?? 0,
      account: email,
      others,
    },
    { headers: { "cache-control": "no-store" } }
  );
}

async function add(
  request: Request,
  db: D1Database,
  viewer: Viewer,
  now: number
): Promise<Response> {
  const text = await request.text();
  if (text.length > MAX_BODY) {
    return fail(413, "The item is too long.");
  }
  const item = parseItem(text, viewer);
  if (typeof item === "string") {
    return fail(400, item);
  }
  await db
    .prepare(
      "INSERT INTO items (id, owner, title, notes, area, priority, position, created, family, whom, level) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING"
    )
    .bind(
      item.id,
      viewer.email,
      item.title,
      item.notes,
      item.area,
      item.priority,
      item.position,
      now,
      item.shared ? viewer.family : null,
      item.whom,
      item.level || null
    )
    .run();
  const saved = await db
    .prepare("SELECT 1 FROM items WHERE id = ? AND owner = ?")
    .bind(item.id, viewer.email)
    .first();
  return saved
    ? new Response(null, { status: 204 })
    : fail(409, "That id is taken.");
}

async function purge(
  db: D1Database,
  owner: string,
  id: string
): Promise<Response> {
  const [, left] = await db.batch([
    db
      .prepare(
        "DELETE FROM items WHERE id = ? AND owner = ? AND deleted IS NOT NULL"
      )
      .bind(id, owner),
    db
      .prepare("SELECT 1 FROM items WHERE id = ? AND owner = ?")
      .bind(id, owner),
  ]);
  return (left?.results.length ?? 0) > 0
    ? fail(409, "The item is not in the trash.")
    : new Response(null, { status: 204 });
}

async function update(
  db: D1Database,
  { email, family }: Viewer,
  id: string,
  {
    title,
    was_title,
    notes,
    was_notes,
    area,
    priority,
    level,
    position,
    state,
    shared,
    whom,
  }: Change,
  now: number
): Promise<Response> {
  const ownerOnly = shared !== null || state === "deleted";
  const [saved, found] = await db.batch([
    db
      .prepare(
        `UPDATE items SET
          title = coalesce(?1, title),
          notes = coalesce(?10, notes),
          area = coalesce(?2, area),
          priority = coalesce(?3, priority),
          position = coalesce(?4, position),
          level = CASE WHEN ?16 IS NULL THEN level ELSE nullif(?16, '') END,
          cleared = CASE ?5 WHEN 'open' THEN NULL WHEN 'done' THEN coalesce(cleared, ?6) ELSE cleared END,
          deleted = CASE ?5 WHEN 'open' THEN NULL WHEN 'done' THEN NULL WHEN 'deleted' THEN coalesce(deleted, ?6) ELSE deleted END,
          family = CASE ?13 WHEN 1 THEN ?12 WHEN 0 THEN NULL ELSE family END,
          whom = CASE WHEN ?13 = 0 OR (?13 IS NULL AND family IS NULL) THEN NULL WHEN ?14 IS NULL THEN whom ELSE nullif(?14, '') END
        WHERE id = ?7 AND (owner = ?8 OR (family = ?12 AND deleted IS NULL AND ?15 = 0))
          AND (?9 IS NULL OR title IN (?9, ?1))
          AND (?11 IS NULL OR notes IN (?11, ?10))`
      )
      .bind(
        title,
        area,
        priority,
        position,
        state,
        now,
        id,
        email,
        was_title,
        notes,
        was_notes,
        family,
        shared === null ? null : Number(shared),
        whom,
        Number(ownerOnly),
        level
      ),
    db
      .prepare(`SELECT 1 FROM items WHERE id = ?3 AND ${VISIBLE}`)
      .bind(email, family, id),
    db
      .prepare("DELETE FROM items WHERE owner = ? AND deleted < ?")
      .bind(email, now - KEEP_DELETED_MS),
  ]);
  if ((saved?.meta.changes ?? 0) > 0) {
    return new Response(null, { status: 204 });
  }
  return (found?.results.length ?? 0) > 0
    ? fail(
        409,
        ownerOnly
          ? "Only the person who added the item can do that."
          : "The item was changed somewhere else."
      )
    : fail(404, "No item with that id.");
}

export function parseObject(text: string): Record<string, unknown> | string {
  if (text.length > MAX_BODY) {
    return "The body is too long.";
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return "The body must be JSON.";
  }
  return typeof body === "object" && body !== null
    ? { ...body }
    : "The body must be a JSON object.";
}

function parseItem(text: string, viewer: Viewer): NewItem | string {
  const body = parseObject(text);
  if (typeof body === "string") {
    return body;
  }
  const { id } = body;
  if (typeof id !== "string" || !ID.test(id)) {
    return "id must be 8 to 64 letters, digits or hyphens.";
  }
  const { title, notes, area, priority, level, position, shared, whom } = body;
  const change = checkChange(
    { title, notes, area, priority, level, position, shared, whom },
    viewer
  );
  if (typeof change === "string") {
    return change;
  }
  return change.title && change.area && change.priority
    ? {
        id,
        title: change.title,
        notes: change.notes ?? "",
        area: change.area,
        priority: change.priority,
        level: change.level ?? "",
        position: change.position,
        shared: change.shared === true,
        whom: change.shared === true && change.whom !== "" ? change.whom : null,
      }
    : "title, area and priority are required.";
}

function parseChange(text: string, viewer: Viewer): Change | string {
  const body = parseObject(text);
  return typeof body === "string" ? body : checkChange(body, viewer);
}

type Sharing = Pick<Change, "shared" | "whom">;

function checkSharing(
  { shared = null, whom = null }: Record<string, unknown>,
  { email, family, others }: Viewer
): Sharing | string {
  if (shared !== null && typeof shared !== "boolean") {
    return "shared must be true or false.";
  }
  if (shared === true && family === null) {
    return "There is no family to share with.";
  }
  const people = ["", email, ...others.map((person) => person.email)];
  return whom === null || isOneOf(people, whom)
    ? { shared, whom }
    : "whom must be someone in the family, or blank.";
}

type Words = Pick<Change, "title" | "was_title" | "notes" | "was_notes">;

type Pair = [now: string | null, was: string | null];

function checkText(
  name: string,
  now: unknown,
  was: unknown,
  limit: number
): Pair | string {
  const isText = (value: unknown): value is string | null =>
    value === null || (typeof value === "string" && value.length <= limit);
  if (!isText(now)) {
    return `${name} must be text of at most ${limit} characters.`;
  }
  if (!isText(was) || (was !== null && now === null)) {
    return `was_${name} must be text, sent with ${name}.`;
  }
  return [now?.trim() ?? null, was?.trim() ?? null];
}

function checkWords(body: Record<string, unknown>): Words | string {
  const title = checkText(
    "title",
    body.title ?? null,
    body.was_title ?? null,
    MAX_TITLE
  );
  if (typeof title === "string") {
    return title;
  }
  if (title[0] === "") {
    return "title must not be blank.";
  }
  const notes = checkText(
    "notes",
    body.notes ?? null,
    body.was_notes ?? null,
    MAX_NOTES
  );
  return typeof notes === "string"
    ? notes
    : {
        title: title[0],
        was_title: title[1],
        notes: notes[0],
        was_notes: notes[1],
      };
}

function checkChange(
  body: Record<string, unknown>,
  viewer: Viewer
): Change | string {
  const words = checkWords(body);
  if (typeof words === "string") {
    return words;
  }
  const sharing = checkSharing(body, viewer);
  if (typeof sharing === "string") {
    return sharing;
  }
  const {
    area = null,
    priority = null,
    level = null,
    position = null,
    state = null,
  } = body;
  if (area !== null && !isOneOf(AREAS, area)) {
    return `area must be one of ${AREAS.join(", ")}.`;
  }
  if (priority !== null && !isOneOf(PRIORITIES, priority)) {
    return `priority must be one of ${PRIORITIES.join(", ")}.`;
  }
  if (level !== null && !isOneOf(LEVELS, level)) {
    return "level must be easy, normal, hard or blank.";
  }
  if (
    position !== null &&
    (typeof position !== "number" || !Number.isFinite(position))
  ) {
    return "position must be a number.";
  }
  if (state !== null && !isOneOf(STATES, state)) {
    return `state must be one of ${STATES.join(", ")}.`;
  }
  return {
    ...words,
    ...sharing,
    area,
    priority,
    level,
    position,
    state,
  };
}
