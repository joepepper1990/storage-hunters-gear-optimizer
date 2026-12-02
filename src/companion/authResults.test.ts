import { describe, expect, it } from 'vitest';
import auth from '../test/authResultReads.json';
import history from '../test/itemHistoryReads.json';
import { makeEmptyData, ZERO_STATS } from '../defaults';
import type { AppData, GearItem } from '../types';
import { mergeReading, readItemHistory, type HistoryLog, type OcrLine } from './itemHistory';
import { plausibleRoll, readAuthResult } from './authResults';
import { addToInbox, proposeAuthentications, resolveProposal } from './historyChanges';

const frame = (f: string) => auth.frames.find(x => x.frame === f)!.lines as OcrLine[];
const NOW = '2026-12-02T22:30:00.000Z';
function log(): HistoryLog {
  const l: HistoryLog = { entries: {} };
  for (const f of history.frames) mergeReading(l, readItemHistory(f.lines as OcrLine[]));
  return l;
}
const wristband = (id: string, extra: Partial<GearItem> = {}): GearItem => ({ id, baseName: 'Military Bullet Wristband', name: 'Military Bullet Wristband', slot: 'Wrist',
  stats: { ...ZERO_STATS, luck: 20 }, authenticated: false, authentication: { kind: 'None', effect: '', value: 0 }, favourite: false, createdAt: '', updatedAt: '', ...extra });
function inventory(copies = 1, certs = 2): AppData {
  const d = makeEmptyData();
  d.gear = Array.from({ length: copies }, (_, i) => wristband(`w${i}`, { conditionPct: 80 + i }));
  d.ownedCertificates = [{ id: 'wood3', type: 'Wooden Certificate of Authenticity', quantity: certs, gradeStars: 3 }];
  return d;
}

describe('authentication result screen (real Ally OCR, run 2)', () => {
  it('reads the result with its sign, and refuses the frame where the cursor hid the sign', () => {
    expect(readAuthResult(frame('run2-f0032'), '2026-12-01T20:44Z')).toEqual({ source: 'auth-result', effect: 'Bid Arrow Speed', value: -17, key: 'auth|2026-12-01T20:44Z|Bid Arrow Speed|-17' });
    expect(readAuthResult(frame('run2-f0031'), '2026-12-01T20:44Z')).toBeUndefined(); // "7% Bid Arrow Speed"
    for (const f of ['run2-f0029', 'run2-f0030', 'run2-f0033']) expect(readAuthResult(frame(f), '2026-12-01T20:44Z')).toBeUndefined(); // still spinning, or the list
  });
  it('knows a Wooden certificate rolls Bid Arrow Speed between -60% and -12%', () => {
    expect(plausibleRoll('Wooden Certificate of Authenticity', 'Bid Arrow Speed', -17)).toBe(true);
    expect(plausibleRoll('Wooden Certificate of Authenticity', 'Bid Arrow Speed', -7)).toBe(false);
    expect(plausibleRoll('Wooden Certificate of Authenticity', 'Bid Arrow Speed', 17)).toBe(false);
  });
});

describe('Item History "Used to authenticate" + the result seen on screen', () => {
  const result = { ...readAuthResult(frame('run2-f0032'), '2026-12-01T20:44Z')!, seenAt: '2026-12-01T20:44Z' };

  it('updates the item, takes one certificate off and logs the roll, all from one confirmation', () => {
    const d = inventory();
    const [p] = proposeAuthentications(d, Object.values(log().entries), [result]);
    expect(p).toMatchObject({ kind: 'authenticate', status: 'matched', candidateIds: ['w0'], certificateId: 'wood3',
      auth: { effect: 'Bid Arrow Speed', value: -17, certificateType: 'Wooden Certificate of Authenticity' } });
    expect(p.summary).toBe('Military Bullet Wristband authenticated with a Wooden certificate (3★): -17% Bid Arrow Speed. Update its authentication, take one Wooden certificate off and log the roll?');
    const next = resolveProposal(addToInbox(d, [p]), p.id, 'confirm', NOW);
    expect(next.gear[0]).toMatchObject({ authenticated: true, authentication: { kind: 'Normal', effect: 'Bid Arrow Speed', value: -17 } });
    expect(next.ownedCertificates[0].quantity).toBe(1);
    expect(next.rollLog).toMatchObject([{ itemId: 'w0', newAuthentication: 'Bid Arrow Speed', newValue: -17, certificateId: 'wood3', certificateGradeStars: 3 }]);
  });

  it('asks which copy when there are several, and never guesses', () => {
    const d = inventory(2);
    const [p] = proposeAuthentications(d, Object.values(log().entries), [result]);
    expect(p).toMatchObject({ status: 'ambiguous', candidateIds: ['w0', 'w1'] });
    const inbox = addToInbox(d, [p]);
    expect(resolveProposal(inbox, p.id, 'confirm', NOW)).toBe(inbox);
    expect(resolveProposal(inbox, p.id, 'confirm', NOW, 'w1').gear[1].authentication).toMatchObject({ effect: 'Bid Arrow Speed', value: -17 });
  });

  it('without a readable result, only offers to take the certificate off', () => {
    const d = inventory();
    const [p] = proposeAuthentications(d, Object.values(log().entries), []);
    expect(p).toMatchObject({ kind: 'remove', target: 'certificate', status: 'matched', candidateIds: ['wood3'] });
    const next = resolveProposal(addToInbox(d, [p]), p.id, 'confirm', NOW);
    expect(next.ownedCertificates[0].quantity).toBe(1);
    expect(next.gear[0].authenticated).toBe(false);
    // Two different readings in the same minute: do not choose between them.
    const other = { ...result, value: -40, key: 'x' };
    expect(proposeAuthentications(d, Object.values(log().entries), [result, other])[0].kind).toBe('remove');
  });
});
