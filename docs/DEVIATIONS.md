# Deviations

- `oxlint.config.ts` turns off `landmines/no-explicit-return-types`: a written return type is the contract here, and a function that never returns needs one. `func-style`, `no-use-before-define` and `strict-boolean-expressions` allow hoisted functions and a plain check for an empty string. Test files and `scripts/deploy.ts` may assert a type, because they read answers whose shape another system owns. `apps/app/dev.ts` passes Miniflare's database where Cloudflare's class is named.
- `packages/life` and `packages/screen` are Blood packages, so `workspace.blood` lists them and the Bun workspace does not.
- The formatter covers TypeScript only. Blood 0.0.19 has no formatter: `blood fmt` answers "formatting is not implemented yet".
- `apps/app/worker/items.ts` writes its few SQL statements by hand, with no query library.
- LLVM comes from `apt.llvm.org`, whose packages move. The key is pinned by its SHA-256 and `apt` checks each package against it.
