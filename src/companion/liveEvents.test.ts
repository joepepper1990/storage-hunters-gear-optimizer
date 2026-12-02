import { describe, expect, it } from 'vitest';
import toasts from '../test/saleToastReads.json';
import { makeEmptyData, ZERO_STATS } from '../defaults';
import type { GearItem } from '../types';
import { historyKey, type HistoryEntry, type OcrLine } from './itemHistory';
import { readSaleToasts } from './liveEvents';
import { addToInbox, proposeChanges } from './historyChanges';

const frames = toasts.frames as { frame: string; lines: OcrLine[] }[];
const read = (frame: string) => readSaleToasts(frames.find(f => f.frame === frame)!.lines, '2026-12-01T20:30Z');
const gear = (id: string, extra: Partial<GearItem> = {}): GearItem => ({
  id, baseName: 'Kevlar Shield', name: 'Kevlar Shield', slot: 'Back', stats: { ...ZERO_STATS }, authenticated: false,
  authentication: { kind: 'None', effect: '', value: 0 }, favourite: false, createdAt: '', updatedAt: '', ...extra
});

describe('sale toasts read while playing (real Ally OCR)', () => {
  it('reads a named sale wrapped over two lines', () => {
    expect(read('run1-f0244')).toEqual([expect.objectContaining({
      name: 'Kevlar Shield', price: 123249.09, finalOfferPct: 65, action: 'Sold', mutationsUnknown: true, source: 'toast', issues: [] })]);
    expect(read('run1-f0245').map(e => e.key)).toEqual(read('run1-f0244').map(e => e.key)); // same toast on the next frame
  });
  it('skips nameless sales, toasts whose price was not read, and other notifications', () => {
    for (const f of ['run1-f0140', 'run1-f0141', 'run1-f0111', 'run2-f0344', 'run2-f0266', 'run2-f0300']) expect(read(f)).toEqual([]);
  });
});

describe('a toast and the Item History row for the same sale are one proposal', () => {
  const data = () => { const d = makeEmptyData(); d.gear = [gear('a', { mutation: 'Gold', conditionPct: 80 }), gear('b', { conditionPct: 61 })]; return d; };
  const history = (): HistoryEntry => {
    const e: HistoryEntry = { key: '', utcMinute: '2026-12-01T20:29Z', name: 'Kevlar Shield', mutations: [], action: 'Sold', detail: 'Sold - Shelf Sale',
      channel: 'Shelf Sale', price: 123249.09, conditionPct: 61, issues: [] };
    return { ...e, key: historyKey(e) };
  };

  it('the toast alone asks which copy; the later Item History row replaces it with the exact copy', () => {
    const d = data();
    const fromToast = proposeChanges(d, read('run1-f0244').map(entry => ({ entry, count: 1 })));
    expect(fromToast).toMatchObject([{ status: 'ambiguous', candidateIds: ['a', 'b'] }]);
    const withToast = addToInbox(d, fromToast);
    const fromHistory = proposeChanges(d, [{ entry: history(), count: 1 }]);
    expect(fromHistory[0].id).toBe(fromToast[0].id);
    const both = addToInbox(withToast, fromHistory);
    expect(both.companionInbox!.proposals).toHaveLength(1);
    expect(both.companionInbox!.proposals[0]).toMatchObject({ status: 'matched', candidateIds: ['b'] });
  });

  it('once resolved, neither source proposes the sale again', () => {
    const d = addToInbox(data(), proposeChanges(data(), [{ entry: history(), count: 1 }]));
    const done = { ...d, companionInbox: { proposals: [], resolved: [d.companionInbox!.proposals[0].id] } };
    expect(addToInbox(done, proposeChanges(done, read('run1-f0244').map(entry => ({ entry, count: 1 }))))).toBe(done);
  });
});
