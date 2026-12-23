import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { AlchemyContext } from "alchemy/AlchemyContext";
import { Stage } from "alchemy/Stage";
import { localState } from "alchemy/State";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { OWNERS } from "./apps/app/worker/people";

const HOST = "life.example.com";
const GOOGLE = "00000000-0000-0000-0000-000000000000";

export const App = Effect.gen(function* App() {
  const owners = yield* Cloudflare.Access.Policy("Owners", {
    decision: "allow",
    include: OWNERS.map((email) => ({ email })),
    name: "lifedashboard owners",
    require: [{ loginMethod: GOOGLE }],
  });
  const access = yield* Cloudflare.Access.Application("Access", {
    allowedIdps: [GOOGLE],
    appLauncherVisible: true,
    autoRedirectToIdentity: true,
    destinations: [{ type: "public", uri: HOST }],
    domain: HOST,
    eagerRedirectCookieSetting: true,
    enableBindingCookie: false,
    httpOnlyCookieAttribute: true,
    name: "lifedashboard",
    oauthConfiguration: {
      dynamicClientRegistration: { allowAnyOnLoopback: true, enabled: true },
      enabled: true,
      grant: { accessTokenLifetime: "15m", sessionDuration: "720h" },
    },
    optionsPreflightBypass: false,
    policies: [{ id: owners.policyId, precedence: 1 }],
    sameSiteCookieAttribute: "lax",
    sessionDuration: "720h",
    type: "self_hosted",
  });
  const db = yield* Cloudflare.D1.Database("Db", {
    migrations: "./apps/app/migrations",
    name: "lifedashboard-app",
  });
  const secret = yield* Alchemy.Random("KeySecret");
  return yield* Cloudflare.Website.StaticSite("App", {
    assets: { runWorkerFirst: ["/api/*"] },
    command: "true",
    compatibility: { date: "2026-12-01" },
    domain: { name: HOST, zone: "example.com" },
    env: {
      ACCESS_AUD: access.aud,
      ACCESS_TEAM: "https://example.cloudflareaccess.com",
      AI_KEY: Config.Redacted("DEEPSEEK_API_KEY"),
      DB: db,
      KEY_SECRET: secret.text,
      SORTS: Cloudflare.RateLimit("SORTS", {
        namespaceId: 7301,
        simple: { limit: 6, period: 60 },
      }),
    },
    main: "./apps/app/worker/index.ts",
    memo: false,
    name: "lifedashboard-app",
    observability: { enabled: true, headSamplingRate: 1 },
    outdir: "apps/app/dist",
    workersDev: false,
  });
});

export default Alchemy.Stack(
  "lifedashboard",
  {
    providers: Cloudflare.providers(),
    state: Layer.unwrap(
      Effect.gen(function* state() {
        return (yield* Stage) === "prod" ? Cloudflare.state() : localState();
      })
    ),
  },
  Effect.gen(function* stack() {
    const { dev } = yield* AlchemyContext;
    if ((yield* Stage) !== "prod" && !dev) {
      return yield* Effect.die(
        "only the prod stage deploys, because the resource names are the live ones"
      );
    }
    const app = yield* App;
    return { url: app.url };
  })
);
