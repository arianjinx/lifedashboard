import { AREAS, fail, isOneOf, parseObject, recordOf } from "./items";
import { apiOf, NotionError } from "./notion-api";
import { columnsOf, NEW_DATABASE, plainText, richText } from "./notion-map";
import type { Columns, Fields } from "./notion-map";
import { bringIn, sendOut } from "./notion-move";
import type { Session } from "./notion-move";
import { seal, unseal } from "./seal";

export interface Notion {
  secret: string;
  url: string;
  allow: (who: string) => Promise<boolean>;
}
export const NOTION = "https://api.notion.com";
const TOKEN = /^[\u0021-\u007E]{20,512}$/u;
const ID = /^[0-9a-f]{8}-?(?:[0-9a-f]{4}-?){3}[0-9a-f]{12}$/iu;
const CURSOR = /^\d{1,15}:[A-Za-z0-9-]{0,64}$/u;
const LOCK_MS = 20_000;

function explain(error: unknown): Response {
  const status = error instanceof NotionError ? error.status : 0;
  console.error("notion failed", status);
  if (status === 401) {
    return fail(
      502,
      "Notion no longer accepts the token. Disconnect, then connect with a new one."
    );
  }
  if (status === 403 || status === 404) {
    return fail(502, "The token can't open that database in Notion.");
  }
  return status === 429 || status === 529
    ? fail(503, "Notion asked us to slow down. Try again in a minute.")
    : fail(502, "Notion did not answer. Try again in a moment.");
}

export async function handleNotion(
  request: Request,
  db: D1Database,
  owner: string,
  notion: Notion,
  now: number
): Promise<Response> {
  const { pathname } = new URL(request.url);
  const method = pathname === "/api/notion" ? "GET" : "POST";
  if (request.method !== method) {
    return fail(405, `Use ${method}.`, { allow: method });
  }
  const body = method === "GET" ? {} : parseObject(await request.text());
  if (typeof body === "string") {
    return fail(400, body);
  }
  if (pathname === "/api/notion/connect") {
    return await connect(db, owner, notion, body.token);
  }
  const row = await db
    .prepare("SELECT notion_token FROM people WHERE owner = ?")
    .bind(owner)
    .first<{ notion_token: string | null }>();
  const token =
    typeof row?.notion_token === "string"
      ? await unseal(row.notion_token, notion.secret, owner)
      : null;
  if (token === null) {
    return fail(409, "Connect Notion first.");
  }
  const session = { api: apiOf(notion.url, token), db, now, owner };
  try {
    if (pathname === "/api/notion") {
      return await sources(session);
    }
    if (pathname === "/api/notion/new") {
      return await create(session);
    }
    if (pathname === "/api/notion/in" || pathname === "/api/notion/out") {
      return await step(session, pathname === "/api/notion/in", body);
    }
  } catch (error) {
    return explain(error);
  }
  return fail(404, "No such address.");
}

async function connect(
  db: D1Database,
  owner: string,
  notion: Notion,
  token: unknown
) {
  if (token === "") {
    await db
      .prepare("UPDATE people SET notion_token = NULL WHERE owner = ?")
      .bind(owner)
      .run();
    return new Response(null, { status: 204 });
  }
  if (typeof token !== "string" || !TOKEN.test(token)) {
    return fail(400, "That does not look like a Notion token.");
  }
  if (!(await notion.allow(owner))) {
    return fail(429, "That is a lot at once. Try again in a minute.");
  }
  try {
    await apiOf(notion.url, token).send("GET", "users/me");
  } catch (error) {
    return error instanceof NotionError && error.status === 401
      ? fail(400, "Notion does not accept this token.")
      : fail(502, "Notion could not check the token. Try again.");
  }
  await db
    .prepare(
      "INSERT INTO people (owner, notion_token) VALUES (?1, ?2) ON CONFLICT (owner) DO UPDATE SET notion_token = ?2"
    )
    .bind(owner, await seal(token, notion.secret, owner))
    .run();
  return new Response(null, { status: 204 });
}

const guess = (name: string): Fields["area"] => {
  if (/journal|diary|daily note|jurnal/iu.test(name)) {
    return "journal";
  }
  if (/shopping|groceries|belanja/iu.test(name)) {
    return "buy";
  }
  return /idea|ide\b/iu.test(name) ? "idea" : "do";
};

const describe = (id: string, name: string, columns: Columns) => ({
  area: columns.area ? "" : guess(name),
  id,
  missing: (["area", "level", "priority", "done", "notes"] as const).filter(
    (field) => !columns[field]
  ),
  name,
});

async function sources({ api, db, owner }: Session) {
  const [answer, used] = await Promise.all([
    api.send("POST", "search", {
      filter: { property: "object", value: "data_source" },
      page_size: 100,
      sort: { direction: "descending", timestamp: "last_edited_time" },
    }),
    db
      .prepare("SELECT DISTINCT source FROM notion_links WHERE owner = ?")
      .bind(owner)
      .all<{ source: string }>(),
  ]);
  const known = new Set(used.results.map(({ source }) => source));
  const found = (Array.isArray(answer.results) ? answer.results : [])
    .map(recordOf)
    .flatMap((source) => {
      const columns = columnsOf(source.properties);
      return typeof source.id === "string" &&
        columns &&
        source.in_trash !== true
        ? [describe(source.id, plainText(source.title) || "Untitled", columns)]
        : [];
    });
  const rank = ({ id, missing }: (typeof found)[number]) =>
    known.has(id) ? -1 : missing.length;
  return Response.json(
    { sources: found.toSorted((a, b) => rank(a) - rank(b)) },
    { headers: { "cache-control": "no-store" } }
  );
}

async function create({ api }: Session) {
  const made = await api.send("POST", "databases", {
    initial_data_source: { properties: NEW_DATABASE },
    parent: { type: "workspace", workspace: true },
    title: richText("Life Dashboard"),
  });
  const { id } = recordOf(
    Array.isArray(made.data_sources) ? made.data_sources[0] : undefined
  );
  return typeof id === "string"
    ? Response.json({ area: "", id, missing: [], name: "Life Dashboard" })
    : fail(
        502,
        "Notion did not say where the new database is. Look for it there."
      );
}

async function step(
  session: Session,
  isIn: boolean,
  { source, cursor = "", apply, area = "do" }: Record<string, unknown>
) {
  if (typeof source !== "string" || !ID.test(source)) {
    return fail(400, "source must be the id of a Notion database.");
  }
  if (typeof cursor !== "string" || (cursor !== "" && !CURSOR.test(cursor))) {
    return fail(400, "cursor must come from the last answer.");
  }
  if (typeof apply !== "boolean" || !isOneOf(AREAS, area)) {
    return fail(400, "apply must be true or false, and area a category.");
  }
  const move = { apply, area, cursor, source };
  const run = async () => {
    const { properties } = await session.api.send(
      "GET",
      `data_sources/${source}`
    );
    const columns = columnsOf(properties);
    if (!columns) {
      return fail(400, "That database has no title column.");
    }
    return Response.json(
      isIn
        ? await bringIn(session, move, columns)
        : await sendOut(session, move, columns)
    );
  };
  if (!apply) {
    return await run();
  }
  const { db, owner, now } = session;
  const until = now + LOCK_MS;
  const { meta } = await db
    .prepare(
      "UPDATE people SET notion_until = ?1 WHERE owner = ?2 AND notion_until < ?3"
    )
    .bind(until, owner, now)
    .run();
  if (meta.changes === 0) {
    return fail(
      409,
      "Notion is still busy with the last step. Try again soon."
    );
  }
  try {
    return await run();
  } finally {
    await db
      .prepare(
        "UPDATE people SET notion_until = 0 WHERE owner = ? AND notion_until = ?"
      )
      .bind(owner, until)
      .run();
  }
}
