import { describe, expect, it } from 'vitest';
import { historyKey, type HistoryEntry, type HistoryLog } from './itemHistory';
import { researchRecords } from './research';

const entry = (e: Partial<HistoryEntry>): HistoryEntry => {
  const full: HistoryEntry = { key: '', utcMinute: '2026-12-01T20:44Z', name: 'Rifleman Toy Soldier', mutations: ['Gold'], action: 'Returned', detail: 'Unloaded to inventory', issues: [], ...e };
  return { ...full, key: historyKey(full) };
};

describe('research evidence', () => {
  it('records every action (non-wearables too), items read and paired authentication results, each once', () => {
    const toy = entry({ conditionPct: 80, agoSeconds: 120 });
    const used = entry({ name: 'Wooden Certificate of Authenticity', mutations: [], action: 'Used', detail: 'Used for authentication • Used to authenticate Military Bullet Wristband' });
    const log: HistoryLog = { entries: { [toy.key]: { entry: toy, count: 2 }, [used.key]: { entry: used, count: 1 } } };
    const records = researchRecords(log, [
      { source: 'auth-result', effect: 'Bid Arrow Speed', value: -17, key: 'auth|x', seenAt: '2026-12-01T20:45Z' },
      { source: 'auth-result', effect: 'Bid Arrow Speed', value: -99, key: 'auth|y', seenAt: '2026-12-01T20:45Z' }
    ]);
    const history = records.filter(r => r.kind === 'history');
    expect(history).toHaveLength(3); // two identical toys are two observations
    expect(new Set(records.map(r => r.key)).size).toBe(records.length);
    expect(history[0]).toMatchObject({ observedAt: '2026-12-01T20:44:00Z', data: { name: 'Rifleman Toy Soldier', mutations: ['Gold'], arrival: true, conditionPct: 80 } });
    expect(history[0].data).not.toHaveProperty('agoSeconds');
    const auth = records.filter(r => r.kind === 'auth');
    expect(auth).toEqual([{ key: 'a|auth|x', kind: 'auth', observedAt: '2026-12-01T20:45:00Z',
      data: { effect: 'Bid Arrow Speed', value: -17, certificate: 'Wooden Certificate of Authenticity', certificateStars: undefined, item: 'Military Bullet Wristband' } }]);
  });
});
