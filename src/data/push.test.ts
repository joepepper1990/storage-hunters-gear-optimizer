import { describe, expect, it } from 'vitest';
import { encryptPayload, fromB64u, generateVapidKeys, toB64u, vapidHeader } from '../../supabase/functions/ally-push/webpush';

const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number) {
  const key = await subtle.importKey('raw', ikm as BufferSource, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: salt as BufferSource, info: info as BufferSource }, key, length * 8));
}

describe('notifications sent by the ally-push function', () => {
  it('encrypts a message that only the phone can read (RFC 8291)', async () => {
    // The phone's side: its key pair and auth secret, then decrypt as a browser does.
    const phone = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
    const phonePublic = new Uint8Array(await subtle.exportKey('raw', phone.publicKey));
    const auth = crypto.getRandomValues(new Uint8Array(16));
    const body = await encryptPayload(enc.encode('{"title":"Ally"}'), toB64u(phonePublic), toB64u(auth));
    const salt = body.slice(0, 16), keyLength = body[20], serverPublic = body.slice(21, 21 + keyLength);
    expect(new DataView(body.buffer).getUint32(16)).toBe(4096);
    const serverKey = await subtle.importKey('raw', serverPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const shared = new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: serverKey }, phone.privateKey, 256));
    const info = new Uint8Array([...enc.encode('WebPush: info\0'), ...phonePublic, ...serverPublic]);
    const ikm = await hkdf(auth, shared, info, 32);
    const cek = await subtle.importKey('raw', await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16) as BufferSource, 'AES-GCM', false, ['decrypt']);
    const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
    const plain = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: nonce as BufferSource }, cek, body.slice(21 + keyLength)));
    expect(plain.at(-1)).toBe(2); // last-record padding delimiter
    expect(new TextDecoder().decode(plain.slice(0, -1))).toBe('{"title":"Ally"}');
  });

  it('signs a VAPID token for the push service with the public key attached (RFC 8292)', async () => {
    const keys = await generateVapidKeys();
    const header = await vapidHeader('https://web.push.apple.com/QWxs', keys, 'https://example.com/', 1_800_000_000);
    const [, token, k] = /^vapid t=([^,]+), k=(.+)$/.exec(header)!;
    expect(k).toBe(keys.publicKey);
    const [h, c, s] = token.split('.');
    expect(JSON.parse(new TextDecoder().decode(fromB64u(c)))).toEqual({ aud: 'https://web.push.apple.com', exp: 1_800_000_000 + 12 * 3600, sub: 'https://example.com/' });
    const pub = await subtle.importKey('raw', fromB64u(keys.publicKey) as BufferSource, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    expect(await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, fromB64u(s) as BufferSource, enc.encode(`${h}.${c}`))).toBe(true);
  });
});
