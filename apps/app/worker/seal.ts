const encoder = new TextEncoder();

const toText = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (byte) => String.fromCodePoint(byte)).join(""));
const toBytes = (text: string) =>
  Uint8Array.from(atob(text), (char) => char.codePointAt(0) ?? 0);

async function keyFrom(secret: string) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(secret));
  return await crypto.subtle.importKey("raw", digest, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}

const settings = (iv: Uint8Array<ArrayBuffer>, owner: string) => ({
  additionalData: encoder.encode(owner),
  iv,
  name: "AES-GCM",
});

/** Encrypts `text` so that only the same secret and owner can open it. */
export async function seal(text: string, secret: string, owner: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt(
    settings(iv, owner),
    await keyFrom(secret),
    encoder.encode(text)
  );
  return `${toText(iv)}.${toText(new Uint8Array(sealed))}`;
}

/** Returns what `seal` encrypted, or `null` for another secret, owner or a damaged text. */
export async function unseal(sealed: string, secret: string, owner: string) {
  const [iv = "", body = ""] = sealed.split(".");
  try {
    const text = await crypto.subtle.decrypt(
      settings(toBytes(iv), owner),
      await keyFrom(secret),
      toBytes(body)
    );
    return new TextDecoder().decode(text);
  } catch {
    return null;
  }
}
