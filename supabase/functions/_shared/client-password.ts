// The optional password of a client's page.
//
// Only a slow hash is stored. A browser that gave the right password gets a
// pass worked out from that hash, so the client is not asked on every visit, and
// a new password ends every pass given before.

const ROUNDS = 100_000;
const encoder = new TextEncoder();
const hex = (bytes: ArrayBuffer | Uint8Array) => [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
const bytes = (text: string) => Uint8Array.from(text.match(/../g) ?? [], (pair) => parseInt(pair, 16));

async function derive(password: string, salt: Uint8Array, iterations: number) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password.normalize("NFKC")), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, key, 256));
}
/** Takes the same time wherever the two differ. */
function same(a: string, b: string) {
  let difference = a.length ^ b.length;
  for (let index = 0; index < a.length; index += 1) difference |= a.charCodeAt(index) ^ b.charCodeAt(index % (b.length || 1));
  return difference === 0;
}

export async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `${ROUNDS}.${hex(salt)}.${await derive(password, salt, ROUNDS)}`;
}
export async function isPassword(password: string, stored: string) {
  const [rounds, salt, hash] = stored.split(".");
  return same(await derive(password, bytes(salt), Number(rounds)), hash);
}
export const passFor = async (token: string, stored: string) => hex(await crypto.subtle.digest("SHA-256", encoder.encode(`${token}:${stored}`)));
export const isPass = async (pass: string, token: string, stored: string) => same(pass, await passFor(token, stored));
