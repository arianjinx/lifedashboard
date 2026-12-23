import { cp, mkdir, rm } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

import { $ } from "bun";

const root = path.join(import.meta.dir, "../..");
const web = path.join(import.meta.dir, "web");
const dist = path.join(import.meta.dir, "dist");

const lock = await Bun.file(path.join(root, "package.lock")).text();
function source(name: string): string {
  const hash = lock
    .split("LockedDep {")
    .find((dep) => dep.includes(`name: "${name}"\n`))
    ?.match(/hash: "blake3:(?<hash>[0-9a-f]{64})"/u)?.groups?.hash;
  if (!hash) {
    throw new Error(`package.lock does not pin ${name}`);
  }
  return path.join(homedir(), ".cache/blood/pkgs", hash);
}

async function patch(name: string, edits: [find: string, put: string][] = []) {
  let text = await Bun.file(path.join(source("ui.web"), "js", name)).text();
  for (const [find, put] of edits) {
    if (text.split(find).length !== 2) {
      throw new Error(`${name} no longer holds this text once: ${find}`);
    }
    text = text.replace(find, () => put);
  }
  await Bun.write(path.join(dist, "blood", name), text);
}

await rm(dist, { recursive: true, force: true });
await mkdir(path.join(dist, "blood"), { recursive: true });
await $`blood pkg fetch`.cwd(root).quiet();
await $`blood build web --cdylib --target wasm32-unknown-unknown -o ${path.join(dist, "surface.wasm")}`.cwd(
  root
);

await patch("abi.js");
await patch("trap.js");
await patch("editor.js", [
  [
    "e.clipboardData.getData('text/plain')",
    "b.ariaLabel === 'Notes' ? e.clipboardData.getData('text/plain').replace(/\\r\\n?|\\n/g, '\\ue00a') : e.clipboardData.getData('text/plain')",
  ],
]);
await patch("render.js", [
  [
    "const FACES = {\n",
    `const FACES = {
  16: '400 {s}px LifeIcons',
  17: '600 {s}px LifeTitle,system-ui,sans-serif',
  18: '400 {s}px LifeText,system-ui,sans-serif',
  19: '600 {s}px LifeStrong,system-ui,sans-serif',
  20: '400 {s}px LifeCode,ui-monospace,monospace',
`,
  ],
]);
await patch("window.js", [
  [
    "e.open_surface(width, height, reduced ? 1 : 0)",
    "e.open_surface(width, height, reduced ? 1 : 0, crypto.getRandomValues(new BigUint64Array(1))[0])",
  ],
  [
    "    get dead() { return dead },\n",
    `    get dead() { return dead },
    call(name, ...rest) { return guard(() => e[name](handle, ...rest)) },
    take() {
      return guard(() => {
        ensurePlane(planes.input, 131072)
        const size = e.next_request(handle, planes.input.ptr, 131072) >>> 0
        return size ? decoder.decode(new Uint8Array(e.memory.buffer, planes.input.ptr, size)) : ''
      })
    },
    text(name) {
      return guard(() => {
        ensurePlane(planes.input, 8192)
        let size = e[name](handle, planes.input.ptr, planes.input.cap) >>> 0
        if (size > planes.input.cap) {
          ensurePlane(planes.input, size)
          size = e[name](handle, planes.input.ptr, size) >>> 0
        }
        return size ? decoder.decode(new Uint8Array(e.memory.buffer, planes.input.ptr, size)) : ''
      })
    },
    give(name, text, ...before) {
      const bytes = encoder.encode(text)
      return guard(() => {
        ensurePlane(planes.input, Math.max(bytes.length, 1))
        new Uint8Array(e.memory.buffer, planes.input.ptr, bytes.length).set(bytes)
        return !!e[name](handle, ...before, planes.input.ptr, bytes.length)
      })
    },
    settle(status, body) {
      const bytes = encoder.encode(body)
      guard(() => {
        ensurePlane(planes.input, Math.max(bytes.length, 1))
        new Uint8Array(e.memory.buffer, planes.input.ptr, bytes.length).set(bytes)
        e.settle_request(handle, status, planes.input.ptr, bytes.length)
      })
    },
`,
  ],
]);
await patch("host.js", [
  [
    "node instanceof HTMLInputElement :",
    "(node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) :",
  ],
  [
    "document.createElement(input ? 'input' : 'button')",
    `document.createElement(input ? (long ? 'textarea' : 'input') : 'button')
    if (input) { b.autocomplete = 'off'; b.enterKeyHint = c === 'Notes' ? 'enter' : 'done' }
    if (long) {
      const { get, set } = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')
      Object.defineProperty(b, 'value', {
        get() { return get.call(this).replaceAll('\\n', '\\ue00a') },
        set(text) { set.call(this, text.replaceAll('\\ue00a', '\\n')) },
      })
    }`,
  ],
  [
    "  function create(id, input) {",
    "  function create(id, input, c) {\n    const long = input && (c === 'Notes' || c === 'Title')",
  ],
  ["b ??= create(c.id, input)", "b ??= create(c.id, input, c.name)"],
  [
    "  : key === 'Escape' ? 27\n",
    "  : key === 'Escape' ? 27\n  : key === 'Backspace' ? 127\n  : key === 'Delete' ? 63272\n  : key === 'ArrowUp' ? 63232\n  : key === 'ArrowDown' ? 63233\n  : key === 'ArrowLeft' ? 63234\n  : key === 'ArrowRight' ? 63235\n",
  ],
  [
    "if (pointer !== null || e.button !== 0 || !e.isPrimary) return",
    "if (pointer !== null || e.button !== 0 || !e.isPrimary || (e.ctrlKey && navigator.platform.startsWith('Mac'))) return",
  ],
  [
    "    listen(surface, 'pointerup', onPointerUp)\n",
    `    listen(surface, 'pointerup', onPointerUp)
    listen(surface, 'contextmenu', e => {
      if (tornDown || e.shiftKey || e.pointerType === 'touch' || isInputElement(e.target) || e.target.tagName === 'TEXTAREA') return
      const pt = readPoint(e)
      if (!pt) return
      e.preventDefault()
      const RIGHT = 1 << 16
      send(ev.move, 0, pt[0], pt[1])
      send(ev.down, RIGHT, pt[0], pt[1])
      send(ev.up, RIGHT, pt[0], pt[1])
    })
`,
  ],
  [
    "const frame = send(ev.down, 0, pt[0], pt[1])",
    "const frame = send(ev.down, (command(e) ? 1 : 0) | (e.shiftKey ? 2 : 0), pt[0], pt[1])",
  ],
  [
    "    if (e.defaultPrevented || e.metaKey || e.altKey || e.ctrlKey || e.isComposing) return\n",
    `    if (!e.defaultPrevented && command(e) && !e.altKey && !e.shiftKey && 'acz'.includes(e.key) && !isTextTarget(e.target)) {
      e.preventDefault()
      if (!e.repeat) send(ev.key, 1, e.key.codePointAt(0))
      return
    }
    if (e.defaultPrevented || e.metaKey || e.altKey || e.ctrlKey || e.isComposing) return
`,
  ],
  [
    "const keyCode = key =>",
    `const command = e => navigator.platform.startsWith('Mac') ? e.metaKey : e.ctrlKey
// The button of a part that takes presses has no name and is hidden, so it is no stop for Tab. It has to show to take the keyboard.
const reveal = node => {
  if (node.ariaLabel !== '') return
  node.style.visibility = 'visible'
  node.style.outline = 'none'
  node.addEventListener('blur', () => { node.style.visibility = '' }, { once: true })
}
const keyCode = key =>`,
  ],
  [
    "          target.focus({ preventScroll: true })\n",
    "          reveal(target)\n          target.focus({ preventScroll: true })\n",
  ],
  [
    "          el.focus({ preventScroll: true })\n",
    "          reveal(el)\n          el.focus({ preventScroll: true })\n",
  ],
  ["load('surface.wasm')", "load('/surface.wasm')"],
  [
    "    if (sendSeq !== mySeq) return lastFrame\n",
    "    globalThis.lifePump(ui, () => send())\n    if (sendSeq !== mySeq) return lastFrame\n",
  ],
  [
    "      if (e.target.isComposing?.()) return\n      if (e.key === 'Escape'",
    "      if (e.target.isComposing?.()) return\n      if (e.key === 'Enter' && e.target.ariaLabel !== 'Notes' && inAccess(e.target)) {\n        e.preventDefault()\n        if (!e.repeat) send(ev.key, 0, 13)\n        return\n      }\n      if (e.key === 'Escape'",
  ],
]);
await cp(
  path.join(source("ui"), "linux/shaders.wgsl.inc"),
  path.join(dist, "blood/ui.wgsl")
);
await Promise.all(
  ["icons", "title", "text", "strong", "code"].map(async (name) => {
    await cp(
      path.join(root, `packages/screen/fonts/${name}.woff2`),
      path.join(dist, `fonts/${name}.woff2`)
    );
  })
);
await Promise.all(
  ["index.html", "style.css", "site.webmanifest"].map(async (name) => {
    await cp(path.join(web, name), path.join(dist, name));
  })
);
await Promise.all(
  ["icon.svg", "icon-180.png", "icon-192.png", "icon-512.png"].map(
    async (name) => {
      await cp(path.join(import.meta.dir, "icon", name), path.join(dist, name));
    }
  )
);
await Bun.write(
  path.join(dist, "_headers"),
  "/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n  Content-Security-Policy: frame-ancestors 'none'\n"
);
await Bun.write(path.join(dist, "robots.txt"), "User-agent: *\nDisallow: /\n");

const bundle = await Bun.build({
  entrypoints: [path.join(web, "main.ts")],
  outdir: dist,
  target: "browser",
  minify: true,
});
const worker = await Bun.build({
  entrypoints: [path.join(web, "offline.ts")],
  target: "browser",
  minify: true,
});
const files = [...new Bun.Glob("**/*").scanSync(dist)]
  .filter((name) => !["_headers", "robots.txt"].includes(name))
  .toSorted();
const digest = new Bun.CryptoHasher("sha256");
const contents = await Promise.all(
  files.map(async (name) => await Bun.file(path.join(dist, name)).bytes())
);
for (const [n, bytes] of contents.entries()) {
  digest.update(`${files[n]}\n`).update(bytes);
}
const [script] = worker.outputs;
if (!(worker.success && script)) {
  throw new AggregateError(worker.logs, "offline.ts did not build");
}
await Bun.write(
  path.join(dist, "offline.js"),
  `const VERSION=${JSON.stringify(digest.digest("hex").slice(0, 16))},FILES=${JSON.stringify(files.map((name) => (name === "index.html" ? "/" : `/${name}`)))};\n${await script.text()}`
);
if (!bundle.success) {
  throw new AggregateError(bundle.logs, "main.ts did not build");
}
console.log(
  `built ${dist}: surface.wasm ${Bun.file(path.join(dist, "surface.wasm")).size} bytes`
);
