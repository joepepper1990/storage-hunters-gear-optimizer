// Writes dist/companion-core.json beside the bundle: the version, the data schema it
// understands and its SHA-256, so the companion can check what it downloaded.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import vm from 'node:vm';

const file = new URL('../dist/companion-core.js', import.meta.url);
const source = readFileSync(file, 'utf8');
const sandbox = { crypto: { randomUUID: () => '00000000-0000-4000-8000-000000000000' }, JSON, Date, Math };
sandbox.globalThis = sandbox;
vm.runInNewContext(source, sandbox);
const core = sandbox.SHCore;
if (!core || typeof core.parsePanel !== 'function') throw new Error('companion-core.js did not define SHCore');
const appVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const manifest = { file: 'companion-core.js', appVersion, schemaVersion: core.schemaVersion,
  sha256: createHash('sha256').update(source).digest('hex'), bytes: Buffer.byteLength(source) };
writeFileSync(new URL('../dist/companion-core.json', import.meta.url), JSON.stringify(manifest, null, 2) + '\n');
console.log('companion core', manifest.appVersion, 'schema', manifest.schemaVersion, manifest.sha256.slice(0, 12), manifest.bytes, 'bytes');
