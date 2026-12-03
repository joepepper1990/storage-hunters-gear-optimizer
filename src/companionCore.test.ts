import auctionReads from './test/auctionWonReads.json';
import totalReads from './test/totalBonusesReads.json';
import { describe, expect, it } from 'vitest';
import { SHCore } from './companion-core';
import { makeInitialData } from './defaults';
import { PANEL_READS } from './test/panelReads';
import historyReads from './test/itemHistoryReads.json';
import toastReads from './test/saleToastReads.json';
import screenReads from './test/itemScreenReads.json';
import tooltipReads from './test/tooltipReads.json';
import authReads from './test/authResultReads.json';
import gridReads from './test/gridReads.json';
import luckReads from './test/luckPanelReads.json';

/**
 * Parity cases for the Windows companion. Each case is a call to the shared core with JSON
 * arguments and the JSON result the website's own code gives. The companion's test suite
 * replays the same file through the published bundle in its JavaScript engine, so a
 * difference between the two shows up as a failing test on one side or the other.
 * Regenerate after an intended change with: UPDATE_CORE_FIXTURES=1 npx vitest run src/companionCore.test.ts
 */
const FILE = 'companion/fixtures/core-parity.json';
// Node's file API, loaded without needing Node's type definitions in the website build.
const fs = await import(/* @vite-ignore */ 'node:fs' as string) as {
  existsSync(path: string): boolean; readFileSync(path: string, encoding: 'utf8'): string; writeFileSync(path: string, text: string): void };
const update = Boolean((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.UPDATE_CORE_FIXTURES);
const NOW = '2026-12-01T00:00:00.000Z', ID = '11111111-1111-4111-8111-111111111111';

/** The inventory is stored once; "$data" in a case's arguments stands for it, and a result that
 * is a whole inventory is recorded as its fingerprint, which keeps the file small. */
function cases(data: string) {
  const out: Array<{ name: string; fn: string; args: string[]; expected: string; expectedIs: 'json' | 'fingerprint' }> = [];
  const call = (name: string, fn: 'normalise' | 'parsePanel' | 'matchDraft' | 'applyDraft' | 'fingerprint' | 'readItemHistory' | 'mergeHistory' | 'proposeFromHistory' | 'readSaleToasts' | 'readItemLabels' | 'readDetailPanel' | 'proposeAll' | 'readTooltips' | 'readAuthResult' | 'readTotalBonuses' | 'researchRecords' | 'readAuctionWon' | 'readGrid' | 'readPlacedGavels' | 'readLuckPanel', ...args: string[]) => {
    const result = (SHCore[fn] as (...a: string[]) => string)(...args);
    const whole = fn === 'normalise' || fn === 'applyDraft' || fn === 'proposeFromHistory' || fn === 'proposeAll';
    out.push({ name, fn, args: args.map(a => a === data ? '$data' : a), expected: whole ? SHCore.fingerprint(result) : result, expectedIs: whole ? 'fingerprint' : 'json' });
    return result;
  };
  call('normalise seeded data', 'normalise', data);
  call('fingerprint seeded data', 'fingerprint', data);
  for (const { name, read } of PANEL_READS) {
    const draft = call(`parse: ${name}`, 'parsePanel', JSON.stringify(read), data);
    const match = call(`match: ${name}`, 'matchDraft', data, draft);
    if ((JSON.parse(match) as { status: string }).status !== 'invalid') call(`apply: ${name}`, 'applyDraft', data, draft, NOW, ID);
  }
  let log = JSON.stringify({ entries: {} });
  for (const frame of ['f0096', 'f0098', 'f0100', 'f0118', 'f0124', 'f0140']) {
    const reading = call(`item history: ${frame}`, 'readItemHistory', JSON.stringify(historyReads.frames.find(f => f.frame === frame)!.lines));
    log = JSON.stringify((JSON.parse(call(`merge history: ${frame}`, 'mergeHistory', log, reading)) as { log: unknown }).log);
  }
  for (const frame of ['run1-f0244', 'run1-f0140']) {
    const reading = call(`sale toast: ${frame}`, 'readSaleToasts', JSON.stringify(toastReads.frames.find(f => f.frame === frame)!.lines), '2026-12-01T20:30Z');
    log = JSON.stringify((JSON.parse(call(`merge toast: ${frame}`, 'mergeHistory', log, reading)) as { log: unknown }).log);
  }
  call('propose from history', 'proposeFromHistory', data, log);
  const items: unknown[] = [];
  for (const frame of ['run2-f0359', 'run2-f0264', 'run2-f0267']) {
    const read = call(`item label: ${frame}`, 'readItemLabels', JSON.stringify(screenReads.labels.find(f => f.frame === frame)!.lines), data);
    items.push(...(JSON.parse(read) as object[]).map(i => ({ ...i, seenAt: '2026-12-01T21:05Z' })));
  }
  for (const frame of ['run2-f0062', 'run2-f0017']) {
    const p = screenReads.panels.find(f => f.frame === frame)!;
    const read = JSON.parse(call(`detail panel: ${frame}`, 'readDetailPanel', JSON.stringify(p.lines), String(p.stars))) as object | null;
    if (read) items.push({ ...read, seenAt: '2026-12-01T20:45Z' });
  }
  for (const frame of ['run1-f0111', 'run1-f0102']) {
    const read = call(`tooltip: ${frame}`, 'readTooltips', JSON.stringify(tooltipReads.tooltips.find(f => f.frame === frame)!.lines));
    items.push(...(JSON.parse(read) as object[]).map(i => ({ ...i, seenAt: '2026-12-01T18:30Z' })));
  }
  for (const frame of ['run2-f0032', 'run2-f0031']) {
    const read = JSON.parse(call(`auth result: ${frame}`, 'readAuthResult', JSON.stringify(authReads.frames.find(f => f.frame === frame)!.lines), '2026-12-01T20:44Z')) as object | null;
    if (read) items.push({ ...read, seenAt: '2026-12-01T20:44Z' });
  }
  const totals = JSON.parse(call('total bonuses: run1-f0098', 'readTotalBonuses', JSON.stringify(totalReads.frames[0].lines))) as object | null;
  if (totals) items.push({ ...totals, seenAt: '2026-12-01T18:30Z' });
  const won = JSON.parse(call('auction won: run2-f0351', 'readAuctionWon', JSON.stringify(auctionReads.frames[0].lines), '2026-12-01T20:40Z')) as object | null;
  if (won) items.push({ ...won, seenAt: '2026-12-01T20:40Z' });
  for (const frame of ['run2-f0011', 'run1-f0083']) {
    const read = call(`grid: ${frame}`, 'readGrid', JSON.stringify(gridReads.grids.find(f => f.frame === frame)!.lines), '1080');
    items.push(...(JSON.parse(read) as object[]).map(i => ({ ...i, seenAt: '2026-12-01T20:30Z' })));
  }
  const placed = call('placed gavels: run2-f0037', 'readPlacedGavels', JSON.stringify(gridReads.placed.find(f => f.frame === 'run2-f0037')!.lines));
  items.push(...(JSON.parse(placed) as object[]).map(i => ({ ...i, seenAt: '2026-12-01T20:00Z' })));
  for (const frame of ['run1-f0266', 'run1-f0267']) {
    const read = JSON.parse(call(`luck panel: ${frame}`, 'readLuckPanel', JSON.stringify(luckReads.frames.find(f => f.frame === frame)!.lines), '2026-12-01T17:02Z')) as object | null;
    if (read) items.push({ ...read, seenAt: '2026-12-01T17:02Z' });
  }
  call('research records', 'researchRecords', log, JSON.stringify(items));
  call('propose all', 'proposeAll', data, log, JSON.stringify(items), NOW);
  return out;
}

describe('shared core for the companion', () => {
  it('reports the website version and data schema', () => {
    expect(SHCore.schemaVersion).toBe(makeInitialData().schemaVersion);
    expect(JSON.parse(SHCore.certificateCatalogue()).length).toBeGreaterThan(30);
  });
  it('matches the recorded parity cases the companion replays', () => {
    // The seeded inventory has ids generated per run, so the recorded copy is the fixed input.
    const fresh = update || !fs.existsSync(FILE);
    const data = fresh ? JSON.stringify(makeInitialData()) : (JSON.parse(fs.readFileSync(FILE, 'utf8')) as { data: string }).data;
    const current = { schemaVersion: SHCore.schemaVersion, data, cases: cases(data) };
    if (fresh) fs.writeFileSync(FILE, JSON.stringify(current, null, 1) + '\n');
    expect(JSON.parse(fs.readFileSync(FILE, 'utf8'))).toEqual(current);
    expect(current.cases.length).toBeGreaterThan(30);
  });
});
