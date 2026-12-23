<img src="apps/app/icon/icon-192.png" width="96" height="96" alt="Icon: an amber drop falling into an inbox tray">

# lifedashboard

To-do and journal app for the web and macOS, an experiment in building a real app with the Blood language.

![Life Dashboard on sample items: four counts, a quick dump field, tabs for six areas, and cards under Do and Buy](docs/images/hero.png)

> [!NOTE]
> This experiment is finished and the repository is archived. Its hosted version and database were deleted, so there is no live demo. You can still run it on your own computer with sample items.

## Why it exists

[Blood](https://blood-lang.org) is a young programming language with its own UI package. This project tested whether it can carry an app for daily use, on the web and on the Mac, from one set of screens.

It worked, with extra code around the edges. About 4,000 lines of Blood hold the list, its offline queue and every screen, and both apps share them. The browser app adds about 320 lines of Blood and 570 of TypeScript. The Mac app adds about 1,200 lines of Blood and 360 of Objective-C. The server is TypeScript on Cloudflare Workers.

What got in the way with Blood 0.0.19:

- Text fields drop line breaks. Notes use a `<textarea>` in the browser and a system text view on the Mac.
- The browser files treat a finger as a mouse. `apps/app/web/touch.ts` adds scrolling by touch and dragging after a hold.
- The WebAssembly build did not link with LLVM 19. It links with LLVM 23.
- `blood fmt` answers that formatting is not implemented yet.
- A Mac window takes at most 16 typed characters between two screen updates and drops the rest. Typing by hand and pasting are not affected.
- On the Mac, an accessibility tool cannot write into the fields or read the choices in the two menus.

Blood's authors do not call its TLS code ready for production, and the Mac app uses it. Treat this repository as something to learn from.

## What it does

- Type a line, pick an area and a priority, and press Enter. The areas are Do, Buy, Routine, Don't, Idea and Journal.
- Edit a card, drag it to another place or area, or drag over empty space to select several cards.
- Keep working offline. Changes wait on the device and are sent when the connection is back.
- Recover a deleted item from Trash for 30 days.
- Share single items with one other person. Everything else stays private to the person who added it.
- Write down everything on your mind and have DeepSeek split it into items, each with an area, a level and a priority judged against your goals.
- Copy items to and from a Notion database.

![Three items found in one written line, each with an area, a level and a priority](docs/images/review.png)

![Two journal entries on their cards](docs/images/journal.png)

The app works best in a desktop window. I tested the web app in Safari on iOS, and it is close to unusable there.

## Quick start

```sh
git clone https://github.com/arianjinx/lifedashboard.git
cd lifedashboard
bash .agents/setup
export PATH="$HOME/.blood/bin:$HOME/.bun/bin:$PATH"
bun run dev
```

Open the address it prints. The page shows eight sample items, kept in memory until you stop the server. Sorting and Notion use stand-ins here, so you need no account and no key.

## Requirements

- Linux on x86-64 or arm64, or a Mac with Apple silicon
- On Linux, `apt` and `sudo` rights, because setup installs LLVM 23
- On a Mac, macOS 15 or later, the Xcode Command Line Tools and Homebrew, because setup installs `lld`

## Host your own copy

The hostname, the sign-in settings and the two people in the code are placeholders. Replace them in these four files:

- `alchemy.run.ts`
- `scripts/deploy.ts`
- `apps/app/mac/auth/auth.blood`
- `apps/app/worker/people.ts`

Then set the variables that [.env.example](.env.example) names and run `bun run deploy`. It creates a Worker, a D1 database and a Cloudflare Access application in your account.

The Mac app needs that server. `bun run install:app` builds it, signs it with your Developer ID and puts it in `/Applications`. It is not notarized, so build it on the Mac that runs it.

## Development

```sh
bun run test
bun run lint
scripts/verify.sh
```

`scripts/verify.sh` runs every check, and the pre-push hook runs it too. [AGENTS.md](AGENTS.md) holds the rules a coding agent needs, and `.agents/setup` prepares a cloud machine for one.

## Project structure

- `packages/life`: the list, its queue of unsent changes, and text measuring
- `packages/screen`: the screens both apps draw
- `apps/app/web`: the browser app, compiled to WebAssembly
- `apps/app/mac`: the Mac app. `auth` is the sign-in logic, `ship` the program people run, and `rig` the same program for tests
- `apps/app/worker`: the API on Cloudflare Workers and D1
- `alchemy.run.ts`: every Cloudflare resource

## Contributing

The repository is archived, so it takes no issues or pull requests. Fork it if you want to continue.

## Credits

- [Blood](https://github.com/anomalyco/blood) and its UI package, by its authors
- [Outfit](https://github.com/Outfitio/Outfit-Fonts) and [Geist and Geist Mono](https://github.com/vercel/geist-font), SIL Open Font License 1.1
- [Material Symbols](https://github.com/google/material-design-icons) by Google, Apache License 2.0
- [Alchemy](https://alchemy.run), which describes the Cloudflare resources in TypeScript

## License

[MIT](LICENSE), Arian Pradana. The fonts keep their own licences, which are in `packages/screen/fonts`.
