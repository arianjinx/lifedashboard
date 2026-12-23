import path from "node:path";
import { stripVTControlCharacters } from "node:util";

const SITE = "https://life.example.com/";
const SIGN_IN = "https://example.cloudflareaccess.com/";
const SECRETS = [
  "CLOUDFLARE_API_TOKEN",
  "CLOUDFLARE_ACCOUNT_ID",
  "DEEPSEEK_API_KEY",
];
const FLAGS = ["--plan", "--allow-replace"];
const root = path.join(import.meta.dir, "..");

function fail(why: string): never {
  console.error(`deploy: ${why}`);
  process.exit(1);
}

function run(cmd: string[], env: NodeJS.ProcessEnv = process.env): string {
  const proc = Bun.spawnSync(cmd, { cwd: root, env, stderr: "inherit" });
  const out = proc.stdout.toString().trim();
  if (proc.exitCode !== 0) {
    fail(`${cmd.join(" ")} failed\n${out}`);
  }
  return out;
}

function requireMain(): string {
  if (run(["git", "status", "--porcelain"])) {
    fail("the tree has uncommitted changes");
  }
  run(["git", "fetch", "--quiet", "origin", "main"]);
  const head = run(["git", "rev-parse", "HEAD"]);
  if (head !== run(["git", "rev-parse", "origin/main"])) {
    fail("HEAD is not origin/main; only main deploys");
  }
  return head;
}

async function requireStateStore() {
  const api = await Bun.file(
    path.join(
      root,
      "node_modules/@alchemy.run/cloudflare/src/StateStore/Api.ts"
    )
  ).text();
  const want = /^export const STATE_STORE_VERSION = (?<version>\d+)/mu.exec(api)
    ?.groups?.version;
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/workers/scripts/alchemy-state-store/settings`,
    {
      headers: { authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}` },
    }
  );
  if (response.status === 404) {
    return;
  }
  if (!response.ok) {
    fail(`reading the state store returned HTTP ${response.status}`);
  }
  const { result } = (await response.json()) as {
    result: { bindings: { name: string; text?: string }[] };
  };
  const have = result.bindings.find(
    ({ name }) => name === "ALCHEMY_STATE_STORE_VERSION"
  )?.text;
  if (!(want && want === have)) {
    fail(`this Alchemy expects state store v${want}, the account has v${have}`);
  }
}

function requireSafePlan(plan: string) {
  const text = stripVTControlCharacters(plan);
  if (!/\bPlan: /u.test(text)) {
    fail("alchemy printed no plan");
  }
  const lost = text
    .split("\n")
    .filter((line) => /\] (?:replace|delete|orphaned)\b/u.test(line));
  if (lost.length && !process.argv.includes("--allow-replace")) {
    fail(
      `the plan replaces or deletes a resource:\n${lost.join("\n")}\nThe owner approves it, then pass --allow-replace`
    );
  }
}

const probe = async (address: string, headers: Record<string, string> = {}) =>
  await fetch(new URL(address, SITE), {
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(20_000),
  });

async function checkLive() {
  const browser = { accept: "text/html" };
  await Promise.all(
    ["/", "/surface.wasm", "/api/items"].map(async (address) => {
      const response = await probe(address, browser);
      const to = response.headers.get("location") ?? "";
      if (response.status !== 302 || !to.startsWith(SIGN_IN)) {
        fail(`deployed, but ${address} answered ${response.status} ${to}`);
      }
    })
  );
  const forged = {
    "x-requested-with": "XMLHttpRequest",
    cookie: "CF_Authorization=a.b.c",
  };
  const { status } = await probe("/api/items", forged);
  if (status !== 401) {
    fail(`deployed, but a forged session answered ${status}`);
  }
}

const unknown = process.argv.slice(2).filter((flag) => !FLAGS.includes(flag));
if (unknown.length) {
  fail(`unknown flag ${unknown.join(" ")}; valid: ${FLAGS.join(" ")}`);
}
const missing = SECRETS.filter((name) => !process.env[name]);
if (missing.length) {
  fail(`${missing.join(" and ")} not set`);
}
const { CLOUDFLARE_API_TOKEN: _, ...withoutToken } = process.env;
const head = requireMain();
run(["scripts/verify.sh"], withoutToken);
await requireStateStore();
const plan = run(["bunx", "alchemy", "plan", "--stage", "prod"]);
console.log(plan);
requireSafePlan(plan);
if (!process.argv.includes("--plan")) {
  console.log(run(["bunx", "alchemy", "deploy", "--stage", "prod", "--yes"]));
  await checkLive();
  console.log(`deploy: ${head} is live at ${SITE}`);
}
