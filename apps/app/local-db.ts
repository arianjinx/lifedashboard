import { readdir } from "node:fs/promises";
import path from "node:path";

import { convertV4MiniflareOptions, Miniflare } from "miniflare";

export async function openLocalDb() {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      d1Databases: ["DB"],
      modules: true,
      script: "export default { fetch: () => new Response() }",
    })
  );
  const db = await mf.getD1Database("DB");
  const folder = path.join(import.meta.dir, "migrations");
  const names = await readdir(folder);
  const files = await Promise.all(
    names
      .toSorted()
      .map(async (name) => await Bun.file(path.join(folder, name)).text())
  );
  const sql = files.join(";");
  await db.batch(
    sql
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => db.prepare(part))
  );
  return {
    close: async () => {
      await mf.dispose();
    },
    db,
  };
}
