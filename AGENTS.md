Life Dashboard keeps a person's to-dos, shopping, routines, don'ts, ideas and journal lines in one inbox, as a web app and a Mac app that share one list. Both are written in Blood. It was an experiment in building a real app with Blood, and it is finished. Kind: desktop app and web app, Blood in a Bun workspace.

## Commands

- Set up a machine: `bash .agents/setup`
- Gate, all checks: `scripts/verify.sh`
- Run the web app on sample items: `bun run dev`. `POST /dev/data` with `family` adds shared ones, and `POST /dev/who` with `dev` or `partner` switches the person. `POST /dev/answer` with a status makes every API call answer it, and `0` turns that off
- Build the web app: `bun run build`
- Install the Mac app: `bun run install:app`. `scripts/mac.sh rig` builds a test copy that takes `LIFE_SERVER` (on `127.0.0.1` only), `LIFE_DATA` and `LIFE_BROWSER_FILE`
- Test: `bun run test`. Type check: `bun run typecheck`. Lint: `bun run lint`. Format: `bun run format`
- Remake the icons: `scripts/icon.sh`. Remake the fonts: the command at the top of `scripts/type.py`
- Deploy: `bun run deploy`. Plan only: `bun run deploy --plan`

## Where work runs

This repository is archived, so nothing can be pushed to it. Work in a fork or a clone. `bash .agents/setup` prepares a Linux or macOS machine, and `.claude`, `.cursor` and `.agents/environment.json` run it for a cloud agent. `scripts/where` reports the machine. A Linux machine does everything for the web app and the shared packages. The Mac app needs a Mac.

## Landing

Run `scripts/verify.sh` before each commit. The pre-push hook runs it again.

## Deploys

Nothing is deployed, and the first hosted version was deleted. The hostname, the Access team, the login method and the two people in the code are placeholders. To host a copy, replace every `example.com`, `example.cloudflareaccess.com` and the all-zero login method id in `alchemy.run.ts`, `scripts/deploy.ts`, `apps/app/mac/auth/auth.blood` and `apps/app/worker/people.ts`, and set the names in `.env.example`. Then `bun run deploy` runs the gate, refuses a plan that replaces or deletes a resource, deploys, and checks that a signed-out request gets nothing. Deploy only when the person you work for asks.

## Rules

- Never read `.env`, `.env.*`, `.dev.vars` or another file of secrets. `.env.example` is fine: it holds names only.
- Never put an agent in a commit: not as the author, the committer or a `Co-authored-by` trailer.
- Commits and files never hold a real email, a hostname, a home path or an account id.

## Design

Read `DESIGN.md` before changing what a person sees. It holds the colours, type, sizes and motion, and says what must not move. What only a real phone or the Mac can show goes in `DEVICE_CHECKS.md`.

## How it fits together

- `packages/life` holds the list, the queue of unsent changes and the text measuring. It never imports `ui`, because a test that links `ui` does not link on Linux.
- `packages/screen` draws the screen from that state. Both apps use it.
- An item's place is its `position`, a number. A move sets it between its neighbours, so one move is one request. `PATCH /api/items/<id>` sets only the fields it names, and `POST /api/items/<id>/done` stays only for browser tabs opened before 23 December 2026.
- A change leaves the queue only on our server's own answer: `204`, or a 4xx with our JSON error. Any other answer keeps it, because it came from something in between. Never loosen this.
- An edit carries the words it was written over as `was_title` and `was_notes`. The server answers `409` when it holds others, and the app then keeps both versions. Words the server refuses go to `Store.stuck`, never away.
- `apps/app/worker/people.ts` names who may enter and who is a family. An item is private until the person who added it shares it, which sets its `family`. Every query names the viewer: `VISIBLE` in `items.ts` for reading, and only the owner may share, delete or see Trash. A new query or table with a person's words needs a two-account test in `items.test.ts` before it ships.
- What is typed in the quick dump field is always private, also while the Family list is open.
- "Empty your head" sends its text to `/api/sort`, and `ai.ts` asks DeepSeek. DeepSeek gets the text and the goals, never the list. Its answer is checked field by field and nothing is saved before the person adds it. The text stays in `App.dump` until then.
- `App.next_request` and `App.reply` carry both the queue of changes and `App.asks`, the requests that change no item. The apps call those, never the ones of `Store`. A server call must answer within 15 seconds.
- A person's own keys are stored sealed by `seal.ts` with `KEY_SECRET`, which Alchemy made and keeps. Replacing that secret makes every stored key unreadable.
- Notion moves run only when the person asks, with a look first and in steps of a few seconds. `notion-map.ts` finds each column by the values it takes, `notion-move.ts` compares, and `notion_links` holds what each side was last seen with. A field that changed on both sides is written by nobody. Neither direction deletes, and an item deleted here never comes back.
- Before it makes a page, `findPage` looks for one with the same name, because Notion may have saved a page whose answer was lost. Keep that order.
- `apps/app/fake-notion.ts` stands in for Notion in tests and in `bun run dev`, where any token of 20 characters connects. Never test against a real workspace.
- Every write names its account in `x-account`, and the server refuses it when someone else is signed in.
- A deleted item keeps its row for 30 days and is listed in Trash. Trash is there to recover from a slip: "Put back" is its main action, and only `DELETE /api/items/<id>`, after a yes in the app, removes a row sooner. The server refuses it for an item that is not in Trash.
- Blood's browser files treat a finger as a mouse. `apps/app/web/touch.ts` makes a moving finger scroll and a held one drag.
- Logging out deletes everything of the person from the device: `kept.ts` in the browser, `log_out` in `apps/app/mac/app.blood`. A new file or key with their words must be deleted there too.
- `apps/app/web/offline.ts` serves the app's files from a cache, so the page opens offline. It never touches `/api/` or `/cdn-cgi/`. Sign-in goes through `/api/sign-in`, which the cache can't answer.
- `apps/app/web` is the browser entry point. `apps/app/build.ts` copies Blood's browser files from its package cache with small edits, and fails when a new Blood version changed the text it edits.
- `apps/app/worker` is the API. `items.ts` trusts its `owner` argument, so only `index.ts`, which checks the Access token, may call it in production.
- After a reply reaches the app, call `invalidate()` on the window, or the screen stays as it was.
- Notes are a `<textarea>` in the browser. Blood's fields drop line breaks, so a break travels as U+E00A between the field and `view.blood`, and never reaches the store or the server.
- `App.kept` also holds what was typed but not saved, so a reload or a crash loses no entry. A dialog closed with unsaved words goes to `App.closed` and stays there until the person opens or discards it.
- A right-click on a card, a done row or the page opens `App.context`, and `App.choices` holds its lines. The browser draws the menu. An app with `native_menu` shows the system's and answers with a hotkey.
- `App.selected` holds the selected cards. An action on one of them acts on all of `App.group`, which leaves out cards that are not on screen. `App.band` is the rectangle that selects them. The app around the screen calls `screen.sweep_cards` after each step, because only the drawn page knows where the cards are.
- The keys for a selection work only while the page itself has the keyboard, never in a text field. `build.ts` patches Blood's browser host so that Command-click, Shift-click and Command with A, C or Z reach the app, and so that the page's hidden button can take the keyboard. Keep the keys out of `v.key`, which takes a key before a field does.
- After each message `screen.on` moves the keyboard: into a dialog that opened, back to its card when it closes, and to the next card after a delete. `App.width` must hold the window's width, because a card's place depends on the number of columns.
- Set `App.still` before a step when the input is a key, and clear it on a press. Nothing animates while it is set.
- `App.bottom` is the part of the bottom edge a phone keeps for itself. `fit` in `main.ts` sets it, and gives the page the height above Safari's keyboard, which Safari lays over the page without resizing it.
- `dialog` in `view.blood` draws every dialog. The page sits in `window/frame/page/body`, and `body_id` names it. A dialog sits beside `frame`, so it also covers the Mac's title bar.
- The browser draws a text field's own text, so `style.css` repeats the type and padding of the fields in `view.blood`. The Mac app centres a field's text and caret between its top and bottom padding, so keep those equal. A browser check does not show it.
- The Mac's notes are a system text view (`apps/app/mac/desktop.m`), which draws their hint itself from its own string. The words are `notes_hint` in `view.blood`, and the screen draws none under the view. `apps/app/mac/check/notes.m`, run by the gate on a Mac, holds this.
- `apps/app/mac` keeps all state, the tokens and the Keychain on the UI thread. Its workers only do network requests, answer over a channel and wake the window. A server override belongs in `rig`, never in `ship`.
- Cloudflare Access signs people in, in the browser with its cookie and on the Mac as an OAuth server. `people.ts` names who may enter. Leave Access's binding cookie off: Cloudflare says not to use it with clients that are not a browser, such as the Mac app.
- Blood changes its API between releases. The version is pinned in `.agents/setup` and in `packages/screen/package.blood`; move both together.
