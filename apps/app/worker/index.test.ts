import { afterAll, beforeAll, expect, test } from "bun:test";

import { exportJWK, generateKeyPair, SignJWT } from "jose";

import worker from "./index";

const AUD = "app-audience";
let team = "";
let server: ReturnType<typeof Bun.serve>;
let real: CryptoKeyPair;
let forged: CryptoKeyPair;
const seen: string[] = [];

const env = (over: object = {}) =>
  ({
    ACCESS_AUD: AUD,
    ACCESS_TEAM: team,
    ASSETS: { fetch: () => new Response("page") },
    DB: {
      prepare: () => ({
        bind: (...values: unknown[]) => {
          seen.push(
            ...values.map(String).filter((value) => value.includes("@"))
          );
          return {};
        },
      }),
      batch: () => [{ meta: { changes: 1 } }],
    },
    ...over,
  }) as unknown as Parameters<typeof worker.fetch>[1];

beforeAll(async () => {
  real = await generateKeyPair("RS256", { extractable: true });
  forged = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(real.publicKey)), alg: "RS256", kid: "k" };
  server = Bun.serve({
    fetch: () => Response.json({ keys: [jwk] }),
    port: 0,
  });
  team = `http://localhost:${server.port}`;
});
afterAll(async () => {
  await server.stop(true);
});

interface Claims {
  aud?: string;
  iss?: string;
  exp?: string;
  key?: CryptoKey;
}

const sign = async ({ aud = AUD, iss = team, exp = "1h", key }: Claims = {}) =>
  await new SignJWT({ email: "Me@Example.com" })
    .setProtectedHeader({ alg: "RS256", kid: "k" })
    .setAudience(aud)
    .setIssuer(iss)
    .setExpirationTime(exp)
    .sign(key ?? real.privateKey);

const clear = async (headers: Record<string, string>, over?: object) =>
  await worker.fetch(
    new Request("https://life.test/api/items/device-a-1/done", {
      headers,
      method: "POST",
    }) as Parameters<typeof worker.fetch>[0],
    env(over)
  );
const AJAX = { "x-requested-with": "XMLHttpRequest" };

test("a signed-in person's email, in lower case, owns the write", async () => {
  const token = await sign();
  const answer = await clear({ ...AJAX, "cf-access-jwt-assertion": token });
  expect(answer.status).toBe(204);
  expect(new Set(seen)).toEqual(new Set(["me@example.com"]));
});

test("a write meant for another account is refused", async () => {
  const headers = { ...AJAX, "cf-access-jwt-assertion": await sign() };
  const mine = await clear({ ...headers, "x-account": "me@example.com" });
  expect(mine.status).toBe(204);
  const other = await clear({ ...headers, "x-account": "you@example.com" });
  expect(other.status).toBe(401);
});

test("a write without X-Requested-With is refused", async () => {
  const answer = await clear({ "cf-access-jwt-assertion": await sign() });
  expect(answer.status).toBe(403);
});

test("no token, or one for another app, team, time or key, is refused", async () => {
  const bad = [
    undefined,
    "not-a-token",
    await sign({ aud: "other-app" }),
    await sign({ iss: "https://other.example.com" }),
    await sign({ exp: "-1h" }),
    await sign({ key: forged.privateKey }),
  ];
  const codes = await Promise.all(
    bad.map(async (token) => {
      const { status } = await clear({
        ...AJAX,
        ...(token && { "cf-access-jwt-assertion": token }),
      });
      return status;
    })
  );
  expect(codes).toEqual(bad.map(() => 401));
});

test("an app with no sign-in settings answers nobody", async () => {
  const headers = { ...AJAX, "cf-access-jwt-assertion": await sign() };
  {
    const { status } = await clear(headers, { ACCESS_AUD: "" });
    expect(status).toBe(503);
  }
  {
    const { status } = await clear(headers, { ACCESS_TEAM: "" });
    expect(status).toBe(503);
  }
});
