import { MAX_NOTES, MAX_TITLE, recordOf } from "./items";
import { NotionError } from "./notion-api";
import type { Api } from "./notion-api";
import {
  BLANK,
  changedSince,
  compare,
  readPage,
  relink,
  richText,
  storedSeen,
  writePage,
} from "./notion-map";
import type { Columns, Fields, Link, Seen } from "./notion-map";

export interface Session {
  db: D1Database;
  owner: string;
  now: number;
  api: Api;
}
export interface Move {
  source: string;
  cursor: string;
  apply: boolean;
  area: Fields["area"];
}
interface Row {
  id: string;
  title: string;
  notes: string;
  area: Fields["area"];
  priority: Fields["priority"];
  level: Fields["level"];
  created: number;
  cleared: number | null;
  deleted: number | null;
}
interface LinkRow {
  page: string;
  item: string;
  item_was: string;
  page_was: string;
}
interface Known extends Link {
  page: string;
  item: string;
}
interface Page {
  id: string;
  created: number;
  edited: number;
  gone: boolean;
  properties: unknown;
}

const PAGE_SIZE = 100;
const SENT_AT_ONCE = 12;
const MADE_AT_ONCE = 25;
const NAMES_SHOWN = 5;

const fieldsOf = ({ title, notes, area, priority, level, cleared }: Row) => ({
  area,
  done: cleared !== null,
  level,
  notes,
  priority,
  title,
});

async function load({ db, owner }: Session, source: string) {
  const [items, links] = await db.batch<Row & LinkRow>([
    db
      .prepare(
        "SELECT id, title, notes, area, priority, coalesce(level, '') AS level, created, cleared, deleted FROM items WHERE owner = ? ORDER BY created, id"
      )
      .bind(owner),
    db
      .prepare(
        "SELECT page, item, item_was, page_was FROM notion_links WHERE owner = ? AND source = ?"
      )
      .bind(owner, source),
  ]);
  const known: Known[] = (links?.results ?? []).map((link) => ({
    item: link.item,
    item_was: storedSeen(link.item_was),
    page: link.page,
    page_was: storedSeen(link.page_was),
  }));
  return { known, rows: items?.results ?? [] };
}

const pageOf = (value: unknown): Page => {
  const page = recordOf(value);
  return {
    created: Date.parse(String(page.created_time)) || 0,
    edited: Date.parse(String(page.last_edited_time)) || 0,
    gone: page.in_trash === true || page.is_archived === true,
    id: String(page.id),
    properties: page.properties,
  };
};

const only = (columns: Columns) =>
  Object.values(columns)
    .map(({ name }) => `filter_properties=${encodeURIComponent(name)}`)
    .join("&");

const nameKey = (title: string) => title.trim().toLowerCase();

const isTwin = (columns: Columns, item: Fields, page: Seen) =>
  nameKey(item.title) === nameKey(page.title ?? "") &&
  (!columns.area || page.area === item.area);

const count = () => ({
  changed: 0,
  left: 0,
  names: new Array<string>(),
  new: 0,
});

const cursorOf = (at: number, id: string) => `${at}:${id}`;
function readCursor(cursor: string): [at: number, id: string] {
  const [at = "0", id = ""] = cursor.split(":");
  return [Number(at), id];
}

const add = (
  total: ReturnType<typeof count>,
  kind: "new" | "changed" | "left" | "same",
  title: string
) => {
  if (kind === "same") {
    return;
  }
  total[kind] += 1;
  if (kind !== "left" && total.names.length < NAMES_SHOWN) {
    total.names.push(title);
  }
};

const linkStatement = (
  { db, owner }: Session,
  source: string,
  { page, item, item_was, page_was }: Known,
  isAfterChange: boolean
) =>
  db
    .prepare(
      `INSERT INTO notion_links (owner, source, page, item, item_was, page_was)
      SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE ?7 = 0 OR changes() = 1
      ON CONFLICT (owner, page) DO UPDATE SET item_was = ?5, page_was = ?6`
    )
    .bind(
      owner,
      source,
      page,
      item,
      JSON.stringify(item_was),
      JSON.stringify(page_was),
      Number(isAfterChange)
    );

async function pageText(api: Api, id: string) {
  const { markdown, truncated } = await api.send("GET", `pages/${id}/markdown`);
  const text = typeof markdown === "string" ? markdown.trim() : "";
  return truncated === true || text.length > MAX_NOTES ? null : text;
}

function change(
  session: Session,
  source: string,
  {
    item,
    link,
    next,
    page,
  }: { item: Fields; link: Known; next: Fields; page: Page }
) {
  const { db, now, owner } = session;
  return [
    db
      .prepare(
        `UPDATE items SET title = ?3, notes = ?4, area = ?5, priority = ?6, level = nullif(?7, ''),
          cleared = CASE WHEN ?8 = 1 THEN coalesce(cleared, ?9) ELSE NULL END
        WHERE id = ?1 AND owner = ?2 AND deleted IS NULL AND title = ?10 AND notes = ?11 AND area = ?12
          AND priority = ?13 AND coalesce(level, '') = ?14 AND (cleared IS NOT NULL) = ?15`
      )
      .bind(
        link.item,
        owner,
        next.title,
        next.notes,
        next.area,
        next.priority,
        next.level,
        Number(next.done),
        page.edited || now,
        item.title,
        item.notes,
        item.area,
        item.priority,
        item.level,
        Number(item.done)
      ),
    linkStatement(session, source, link, true),
  ];
}

interface Arrival {
  session: Session;
  move: Move;
  columns: Columns;
  linkOf: Map<string, Known>;
  byId: Map<string, Row>;
  free: Row[];
}
interface Outcome {
  kind: "new" | "changed" | "left" | "same";
  work: D1PreparedStatement[];
}

const nothing = (kind: Outcome["kind"]): Outcome => ({ kind, work: [] });

function locate(
  { byId, columns, free, linkOf }: Arrival,
  id: string,
  seen: Seen
) {
  const link = linkOf.get(id);
  if (link) {
    const row = byId.get(link.item);
    return { isDeleted: !row || row.deleted !== null, link, row };
  }
  const twin = free.findIndex((row) => isTwin(columns, fieldsOf(row), seen));
  return {
    isDeleted: false,
    link,
    row: twin === -1 ? undefined : free.splice(twin, 1)[0],
  };
}

function meet(
  { columns, move, session }: Arrival,
  {
    link,
    page,
    row,
    seen,
  }: { link: Known | undefined; page: Page; row: Row; seen: Seen }
): Outcome {
  const item = fieldsOf(row);
  const { both, same, toApp } = compare(columns, item, seen, link);
  const changes = Object.keys(toApp);
  const other = both.length > 0 ? "left" : "same";
  const kind = changes.length > 0 ? "changed" : other;
  if (!move.apply || (link && kind !== "changed")) {
    return nothing(kind);
  }
  const next: Fields = { ...item, ...toApp };
  const linked = {
    item: row.id,
    page: page.id,
    ...relink(link, next, seen, [...same, ...changes]),
  };
  return {
    kind,
    work: change(session, move.source, { item, link: linked, next, page }),
  };
}

async function arrive(
  { columns, move, session }: Arrival,
  page: Page,
  seen: Seen
): Promise<Outcome> {
  if (!move.apply) {
    return nothing("new");
  }
  const { api, db, now, owner } = session;
  const { notes: typed = "" } = seen;
  const notes = typed === "" ? await pageText(api, page.id) : typed;
  if (notes === null) {
    return nothing("left");
  }
  const item: Fields = { ...BLANK, area: move.area, ...seen, notes };
  const id = crypto.randomUUID();
  const link = {
    item: id,
    page: page.id,
    ...relink(undefined, item, seen, Object.keys(columns)),
  };
  return {
    kind: "new",
    work: [
      db
        .prepare(
          "INSERT INTO items (id, owner, title, notes, area, priority, level, created, cleared) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(
          id,
          owner,
          item.title,
          item.notes,
          item.area,
          item.priority,
          item.level || null,
          page.created || now,
          item.done ? page.edited || now : null
        ),
      linkStatement(session, move.source, link, true),
    ],
  };
}

async function bringPage(arrival: Arrival, page: Page, seen: Seen) {
  const { isDeleted, link, row } = locate(arrival, page.id, seen);
  if (isDeleted) {
    return nothing("same");
  }
  const { notes = "", title = "" } = seen;
  if (title.length > MAX_TITLE || notes.length > MAX_NOTES) {
    return nothing("left");
  }
  return row
    ? meet(arrival, { link, page, row, seen })
    : await arrive(arrival, page, seen);
}

/** Brings one batch of Notion pages in as private items. Items are never deleted, and deleted ones do not return. */
export async function bringIn(session: Session, move: Move, columns: Columns) {
  const { api, db } = session;
  const [skip, from] = readCursor(move.cursor);
  const [answer, { known, rows }] = await Promise.all([
    api.send("POST", `data_sources/${move.source}/query?${only(columns)}`, {
      page_size: PAGE_SIZE,
      result_type: "page",
      sorts: [{ direction: "ascending", timestamp: "created_time" }],
      ...(from && { start_cursor: from }),
    }),
    load(session, move.source),
  ]);
  const linked = new Set(known.map(({ item }) => item));
  const arrival = {
    byId: new Map(rows.map((row) => [row.id, row])),
    columns,
    free: rows.filter(({ deleted, id }) => deleted === null && !linked.has(id)),
    linkOf: new Map(known.map((link) => [link.page, link])),
    move,
    session,
  };
  const pages = (Array.isArray(answer.results) ? answer.results : []).map(
    pageOf
  );
  const total = count();
  const work: D1PreparedStatement[] = [];
  const more = typeof answer.next_cursor === "string" ? answer.next_cursor : "";
  let next = more && cursorOf(0, more);
  let made = 0;
  for (const [at, page] of pages.entries()) {
    const seen = readPage(columns, page.properties);
    if (at < skip || page.gone || !seen.title) {
      continue;
    }
    if (move.apply && (made >= MADE_AT_ONCE || (made > 0 && !api.hasTime()))) {
      next = cursorOf(at, from);
      break;
    }
    try {
      // oxlint-disable-next-line no-await-in-loop -- Notion takes about three requests a second
      const outcome = await bringPage(arrival, page, seen);
      add(total, outcome.kind, seen.title);
      work.push(...outcome.work);
      made += outcome.kind === "new" ? 1 : 0;
    } catch (error) {
      if (made === 0) {
        throw error;
      }
      next = cursorOf(at, from);
      break;
    }
  }
  if (work.length > 0) {
    await db.batch(work);
  }
  return { ...total, next };
}

/** Sends a person's items to Notion, a few at a time. Pages are never deleted. */
export async function sendOut(
  session: Session,
  { source, cursor, apply }: Move,
  columns: Columns
) {
  const { known, rows } = await load(session, source);
  const linkOf = new Map(known.map((link) => [link.item, link]));
  const work = rows.flatMap((row) => {
    const link = linkOf.get(row.id);
    const item = fieldsOf(row);
    return row.deleted !== null ||
      (link && changedSince(columns, item, link.item_was).length === 0)
      ? []
      : [{ item, link, row }];
  });
  const total = count();
  const [created, id] = readCursor(cursor);
  const waiting = work.filter(
    ({ row }) =>
      row.created > created ||
      (row.created === created && row.id > id) ||
      cursor === ""
  );
  if (!apply) {
    for (const { item, link } of waiting) {
      add(total, link ? "changed" : "new", item.title);
    }
    return { ...total, next: "" };
  }
  const pages = new Set(known.map(({ page }) => page));
  let last = cursor;
  let sent = 0;
  for (const { item, link, row } of waiting) {
    if (sent >= SENT_AT_ONCE || (sent > 0 && !session.api.hasTime())) {
      return { ...total, next: last };
    }
    try {
      // oxlint-disable-next-line no-await-in-loop -- Notion takes about three requests a second
      const result = await sendOne(session, source, columns, {
        item,
        link,
        pages,
        row,
      });
      add(total, result, item.title);
    } catch (error) {
      const isRefused = error instanceof NotionError && error.status === 400;
      if (!isRefused && sent === 0) {
        throw error;
      }
      if (!isRefused) {
        return { ...total, next: last };
      }
      total.left += 1;
    }
    sent += 1;
    last = cursorOf(row.created, row.id);
  }
  return { ...total, next: "" };
}

async function findPage(
  { api }: Session,
  source: string,
  columns: Columns,
  {
    item,
    link,
    pages,
  }: { item: Fields; link: Known | undefined; pages: Set<string> }
): Promise<Page | "gone" | undefined> {
  if (link) {
    try {
      const page = pageOf(
        await api.send("GET", `pages/${link.page}?${only(columns)}`)
      );
      return page.gone ? "gone" : page;
    } catch (error) {
      if (error instanceof NotionError && error.status === 404) {
        return "gone";
      }
      throw error;
    }
  }
  const { results } = await api.send(
    "POST",
    `data_sources/${source}/query?${only(columns)}`,
    {
      filter: { property: columns.title.name, title: { equals: item.title } },
      page_size: PAGE_SIZE,
      result_type: "page",
    }
  );
  return (Array.isArray(results) ? results : [])
    .map(pageOf)
    .find(
      (page) =>
        !(page.gone || pages.has(page.id)) &&
        isTwin(columns, item, readPage(columns, page.properties))
    );
}

async function sendOne(
  session: Session,
  source: string,
  columns: Columns,
  {
    item,
    link,
    pages,
    row,
  }: { item: Fields; link: Known | undefined; pages: Set<string>; row: Row }
): Promise<"new" | "changed" | "left"> {
  const { api } = session;
  const page = await findPage(session, source, columns, { item, link, pages });
  if (page === "gone") {
    return "left";
  }
  const save = async (id: string, seen: Seen, settled: readonly string[]) => {
    pages.add(id);
    await linkStatement(
      session,
      source,
      { item: row.id, page: id, ...relink(link, item, seen, settled) },
      false
    ).run();
  };
  if (!page) {
    const made = pageOf(
      await api.send("POST", `pages?${only(columns)}`, {
        notifications: { mode: "silent" },
        parent: { data_source_id: source, type: "data_source_id" },
        properties: writePage(columns, item),
        ...(!columns.notes &&
          item.notes && {
            children: [
              {
                object: "block",
                paragraph: { rich_text: richText(item.notes) },
                type: "paragraph",
              },
            ],
          }),
      })
    );
    await save(
      made.id,
      readPage(columns, made.properties),
      Object.keys(columns)
    );
    return "new";
  }
  const seen = readPage(columns, page.properties);
  const { both, same, toPage } = compare(columns, item, seen, link);
  const sending = Object.keys(toPage);
  let now = seen;
  if (sending.length > 0) {
    const saved = pageOf(
      await api.send("PATCH", `pages/${page.id}?${only(columns)}`, {
        notifications: { mode: "silent" },
        properties: writePage(columns, toPage),
      })
    );
    now = readPage(columns, saved.properties);
  }
  await save(page.id, now, [...same, ...sending]);
  return both.length > 0 && sending.length === 0 ? "left" : "changed";
}
