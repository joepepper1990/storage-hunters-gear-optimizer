/**
 * The companion's JavaScript engine is bare: no browser APIs. The shared core needs two.
 * `structuredClone` is only used on plain data, so a JSON round trip is equivalent here.
 * `crypto.randomUUID` must come from the host (it needs real randomness); a missing one
 * fails loudly instead of producing predictable ids.
 */
const host = globalThis as unknown as { structuredClone?: <T>(value: T) => T; crypto?: { randomUUID?: () => string } };
if (typeof host.structuredClone !== 'function') host.structuredClone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
if (!host.crypto) host.crypto = {};
if (typeof host.crypto.randomUUID !== 'function') host.crypto.randomUUID = () => { throw new Error('The host must provide crypto.randomUUID.'); };
export {};
