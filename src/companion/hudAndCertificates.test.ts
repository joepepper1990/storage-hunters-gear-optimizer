import { describe, expect, it } from 'vitest';
import hud from '../test/hudReads.json';
import certs from '../test/certificatePanelReads.json';
import { makeEmptyData } from '../defaults';
import { readDetailPanel, readHud } from './screenReads';
import { addToInbox, proposeScreenItems } from './historyChanges';
import { autoApply } from './autoApply';
import { researchRecords } from './research';

const MIN = '2026-12-01T18:00Z';
const frame = (name: string) => hud.frames.find(f => f.frame === name)!.lines;

describe('the main screen (Luck total, clock, events)', () => {
  it('reads the Luck total and clock, and event banners even with misread letters', () => {
    expect(readHud(frame('run1-f0083'), MIN)).toEqual({ source: 'hud', luck: 1223, clock: '07:55', key: `hud|${MIN}|1223|` });
    expect(readHud(frame('run1-f0036'), MIN)).toMatchObject({ luck: 1221, clock: '06:08', event: 'Rain' });
    expect(readHud(frame('run2-f0089'), MIN)).toMatchObject({ luck: 1319, event: 'Fishing Season' });
    expect(readHud(frame('run2-f0206'), MIN)).toMatchObject({ luck: 1319, clock: '12:44', event: 'Rain' });
  });
  it('gives nothing when neither the Luck total nor a banner is read', () => {
    expect(readHud(frame('run1-f0003'), MIN)).toBeUndefined();
  });
  it('becomes a research context record', () => {
    const item = { ...readHud(frame('run1-f0036'), MIN)!, seenAt: MIN };
    expect(researchRecords({ entries: {} } as never, [item])).toEqual([{ key: `c|${item.key}`, kind: 'context', observedAt: '2026-12-01T18:00:00Z', data: { luck: 1221, clock: '06:08', event: 'Rain' } }]);
  });
});

describe('certificate detail panels', () => {
  const read = () => readDetailPanel(certs.frames[0].lines, certs.stars)!;
  it('reads type, grade, condition and value from real Windows OCR lines', () => {
    expect(read()).toMatchObject({ source: 'panel', value: 3584, draft: { kind: 'certificate', type: 'Wooden Certificate of Authenticity', stars: 3, conditionPct: 74 } });
  });
  it('adds a type and grade not yet recorded, once, and leaves a known stack alone', () => {
    const d = makeEmptyData(); d.ownedCertificates = [];
    const item = { ...read(), seenAt: MIN };
    const added = autoApply(addToInbox(d, proposeScreenItems(d, [item])), '2026-12-01T18:01:00.000Z');
    expect(added.ownedCertificates).toMatchObject([{ type: 'Wooden Certificate of Authenticity', gradeStars: 3, quantity: 1 }]);
    expect(added.companionInbox!.applied![0].summary).toBe('Added: Wooden certificate (3★, 74% condition).');
    expect(proposeScreenItems(added, [item])).toEqual([]);
    const other = { ...d, ownedCertificates: [{ id: 'w', type: 'Wooden Certificate of Authenticity' as const, quantity: 2, gradeStars: 1 }] };
    expect(proposeScreenItems(other, [item])).toHaveLength(1); // a 3★ is a different stack
  });
});
