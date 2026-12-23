import type * as Cloudflare from "@alchemy.run/cloudflare";
import { createRemoteJWKSet, errors, jwtVerify } from "jose";

import type { App } from "../../../alchemy.run";
import { DEEPSEEK, handleAi } from "./ai";
import { handleItems } from "./items";
import { handleNotion, NOTION } from "./notion";
import { viewerOf } from "./people";

type Env = Cloudflare.InferEnv<typeof App> & { ASSETS: Fetcher };

const AI = new Set(["/api/settings", "/api/goals", "/api/key", "/api/sort"]);

const refuse = (status: number, error: string) =>
  Response.json({ error }, { status });

let keys: ReturnType<typeof createRemoteJWKSet> | undefined;

async function ownerOf(
  request: Request,
  { ACCESS_AUD, ACCESS_TEAM }: Env
): Promise<string | undefined> {
  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token) {
    return undefined;
  }
  keys ??= createRemoteJWKSet(new URL(`${ACCESS_TEAM}/cdn-cgi/access/certs`));
  try {
    const { payload } = await jwtVerify(token, keys, {
      algorithms: ["RS256"],
      audience: ACCESS_AUD,
      issuer: ACCESS_TEAM,
      requiredClaims: ["exp"],
    });
    return typeof payload.email === "string" && payload.email
      ? payload.email.toLowerCase()
      : undefined;
  } catch (error) {
    if (
      error instanceof errors.JOSEError &&
      !(error instanceof errors.JWKSTimeout)
    ) {
      return undefined;
    }
    throw error;
  }
}

export default {
  async fetch(request, env) {
    if (!new URL(request.url).pathname.startsWith("/api/")) {
      return await env.ASSETS.fetch(request);
    }
    if (!(env.ACCESS_AUD && env.ACCESS_TEAM)) {
      return refuse(503, "Sign-in is not set up.");
    }
    const owner = await ownerOf(request, env);
    if (!owner) {
      return refuse(401, "Sign in again.");
    }
    if (
      request.method !== "GET" &&
      request.headers.get("x-requested-with") !== "XMLHttpRequest"
    ) {
      return refuse(403, "Send X-Requested-With: XMLHttpRequest.");
    }
    if (new URL(request.url).pathname === "/api/sign-in") {
      return Response.redirect(new URL("/", request.url).href, 302);
    }
    const account = request.headers.get("x-account");
    if (account && account !== owner) {
      return refuse(401, "Signed in with another account.");
    }
    const viewer = viewerOf(owner);
    const { pathname } = new URL(request.url);
    const allow = async (key: string) => {
      const { success } = await env.SORTS.limit({ key });
      return success;
    };
    if (pathname === "/api/notion" || pathname.startsWith("/api/notion/")) {
      const notion = { allow, secret: env.KEY_SECRET, url: NOTION };
      return await handleNotion(request, env.DB, owner, notion, Date.now());
    }
    if (AI.has(pathname)) {
      const ai = {
        allow,
        key: env.AI_KEY,
        secret: env.KEY_SECRET,
        url: DEEPSEEK,
      };
      return await handleAi(request, env.DB, viewer, ai, Date.now());
    }
    return await handleItems(request, env.DB, viewer, Date.now());
  },
} satisfies ExportedHandler<Env>;
