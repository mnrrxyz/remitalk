const encoder = new TextEncoder();
const decoder = new TextDecoder();
export const utf8 = (s) => encoder.encode(s);
export const toText = (bytes) => decoder.decode(bytes);
export function toB64(buf) {
  let s = '';
  for (const byte of new Uint8Array(buf)) s += String.fromCharCode(byte);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export const fromB64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
export const random = (bytes = 32) => crypto.getRandomValues(new Uint8Array(bytes));
export const sha256 = async (data) => toB64(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? utf8(data) : data));
export const must = (ok, reason) => { if (!ok) throw new Error(reason); };
