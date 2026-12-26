const text = new TextEncoder();
export const utf8 = (s) => text.encode(s);
export const toB64 = (buf) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const fromB64 = (s) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
export const random = (bytes = 32) => crypto.getRandomValues(new Uint8Array(bytes));
export const sha256 = async (s) => toB64(await crypto.subtle.digest('SHA-256', typeof s === 'string' ? utf8(s) : s));
