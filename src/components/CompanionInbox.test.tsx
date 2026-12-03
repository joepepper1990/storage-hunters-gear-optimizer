// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { makeEmptyData, ZERO_STATS } from '../defaults';
import { exportJson, importJson } from '../data/storage';
import { addToInbox, proposeChanges, proposeScreenItems, resolveProposal } from '../companion/historyChanges';
import { historyKey, type HistoryEntry } from '../companion/itemHistory';
import { button, cleanup, click, render, waitFor } from '../test/dom';
import type { AppData, GearItem } from '../types';
import { CompanionInbox } from './CompanionInbox';

afterEach(cleanup);
const NOW = '2026-12-02T09:00:00.000Z';
const gear = (id: string, baseName: string, extra: Partial<GearItem> = {}): GearItem => ({
  id, baseName, name: baseName, slot: 'Back', stats: { ...ZERO_STATS, luck: 50 }, authenticated: false,
  authentication: { kind: 'None', effect: '', value: 0 }, favourite: false, createdAt: '', updatedAt: '', ...extra
});
const entry = (e: Partial<HistoryEntry>): HistoryEntry => {
  const full: HistoryEntry = { key: '', utcMinute: '2026-12-01T20:00Z', name: 'Tactical Vest', mutations: [], action: 'Sold', detail: 'Sold - Shelf Sale', price: 10139.23, issues: [], ...e };
  return { ...full, key: historyKey(full) };
};

function withInbox(): AppData {
  const d = makeEmptyData();
  d.gear = [gear('v1', 'Tactical Vest', { conditionPct: 66 }), gear('v2', 'Tactical Vest', { conditionPct: 71 }), gear('cow', 'Cow Dominus', { conditionPct: 53 })];
  return addToInbox(d, proposeChanges(d, [
    { entry: entry({ name: 'Cow Dominus', conditionPct: 53, price: 107011.17 }), count: 1 },
    { entry: entry({}), count: 1 },
    { entry: entry({ name: 'Kevlar Shield', action: 'Returned', detail: 'Unloaded to inventory', price: undefined }), count: 1 }
  ]));
}

describe('companion inbox data', () => {
  it('survives a backup and reload, and never adds a proposal twice', () => {
    const d = withInbox();
    expect(d.companionInbox?.proposals.map(p => p.status)).toEqual(['matched', 'ambiguous']);
    expect(importJson(exportJson(d)).companionInbox).toEqual(d.companionInbox);
    expect(addToInbox(d, d.companionInbox!.proposals)).toBe(d);
  });
  it('confirming removes the copy and records the resolution; a resolved change is not proposed again', () => {
    const d = withInbox(), cow = d.companionInbox!.proposals[0];
    const next = resolveProposal(d, cow.id, 'confirm', NOW);
    expect(next.gear.map(g => g.id)).toEqual(['v1', 'v2']);
    expect(next.companionInbox).toMatchObject({ resolved: [cow.id] });
    expect(addToInbox(next, [cow]).companionInbox!.proposals.map(p => p.id)).not.toContain(cow.id);
  });
  it('an ambiguous change stays pending until a copy is chosen', () => {
    const d = withInbox(), vest = d.companionInbox!.proposals[1];
    expect(resolveProposal(d, vest.id, 'confirm', NOW)).toBe(d);
    expect(resolveProposal(d, vest.id, 'confirm', NOW, 'v2').gear.map(g => g.id)).toEqual(['v1', 'cow']);
  });
  it('drops malformed proposals when loading', () => {
    const d = withInbox();
    const broken = JSON.parse(exportJson(d)) as AppData;
    (broken.companionInbox!.proposals as unknown[]).push({ id: 'x', kind: 'explode' }, null);
    expect(importJson(JSON.stringify(broken)).companionInbox!.proposals).toHaveLength(2);
  });
});

describe('companion inbox on the phone', () => {
  function Harness({ initial }: { initial: AppData }) {
    const [data, setData] = useState(initial);
    return <><CompanionInbox data={data} setData={setData} /><output id="gear">{data.gear.map(g => g.id).join(',')}</output></>;
  }

  it('says when there is nothing to review', async () => {
    const root = await render(<CompanionInbox data={makeEmptyData()} setData={() => {}} />);
    expect(root.textContent).toContain('Nothing needs you');
  });

  it('confirms a matched sale, and needs a choice before confirming an ambiguous one', async () => {
    const root = await render(<Harness initial={withInbox()} />);
    expect(root.querySelectorAll('.inboxItem')).toHaveLength(2);
    expect(root.textContent).toContain('Cow Dominus: sold for $107,011.17. Remove it from your inventory?');
    await click(root.querySelectorAll<HTMLButtonElement>('.inboxItem button.primary')[0]);
    expect(root.querySelector('#gear')?.textContent).toBe('v1,v2');

    const confirm = button(root, 'Confirm');
    expect(confirm.disabled).toBe(true);
    expect(root.textContent).toContain('66% condition');
    await click(root.querySelectorAll<HTMLInputElement>('.inboxChoice input')[1]);
    expect(button(root, 'Confirm').disabled).toBe(false);
    await click(button(root, 'Confirm'));
    expect(root.querySelector('#gear')?.textContent).toBe('v1');
    expect(root.textContent).toContain('Nothing needs you');
  });

  it('dismissing changes nothing in the inventory', async () => {
    const root = await render(<Harness initial={withInbox()} />);
    await click(button(root, 'Dismiss'));
    await click(button(root, 'Dismiss'));
    expect(root.querySelector('#gear')?.textContent).toBe('v1,v2,cow');
  });
});

describe('verdict for a new item read on screen', () => {
  it('says Equip when the new accessory goes into the best set, and the Keep rules\' verdict otherwise', async () => {
    const d = makeEmptyData();
    d.gear = [gear('h', 'Cap', { slot: 'Head', stats: { ...ZERO_STATS, arrowReduction: 60, luck: 10 } }), gear('b', 'Pack', { slot: 'Back', stats: { ...ZERO_STATS, arrowReduction: 40 } }),
      gear('w', 'Band', { slot: 'Wrist', stats: { ...ZERO_STATS, arrowReduction: 20 } })];
    const draft = (luck: number) => ({ kind: 'gear' as const, baseName: 'Bullet Sash', mutation: 'None', slot: 'Back' as const, stars: 0, conditionPct: 75, warnings: [],
      stats: { ...ZERO_STATS, arrowReduction: 45, luck }, authentication: { kind: 'None' as const, effect: '', value: 0 } });
    const better = proposeScreenItems(d, [{ source: 'label', draft: draft(30), seenAt: '2026-12-01T21:05Z' }]);
    const root = await render(<CompanionInbox data={addToInbox(d, better)} setData={() => {}} />);
    await waitFor(() => expect(root.querySelector('.verdict')?.textContent).toBe('Equip: it goes into your best set.'));
    await cleanup();
    const worse = proposeScreenItems(d, [{ source: 'label', draft: { ...draft(0), stats: { ...ZERO_STATS, arrowReduction: 5 } }, seenAt: '2026-12-01T21:05Z' }]);
    const again = await render(<CompanionInbox data={addToInbox(d, worse)} setData={() => {}} />);
    await waitFor(() => expect(again.querySelector('.verdict')?.textContent).toBe('Keep: useful luck/arrow balance.'));
  });
  it('says Authenticate when an owned certificate could put it into the best set and grading cannot', async () => {
    const d = makeEmptyData();
    d.gear = [gear('h', 'Cap', { slot: 'Head', stats: { ...ZERO_STATS, arrowReduction: 60, luck: 10 } }), gear('b', 'Pack', { slot: 'Back', stats: { ...ZERO_STATS, arrowReduction: 40 } }),
      gear('w', 'Band', { slot: 'Wrist', stats: { ...ZERO_STATS, arrowReduction: 20 } })];
    // Too little Arrow to wear, already 3★: only a Bid Arrow Speed roll could get it in.
    const draft = { kind: 'gear' as const, baseName: 'Bullet Hat', mutation: 'None', slot: 'Head' as const, stars: 3, conditionPct: 75, warnings: [],
      stats: { ...ZERO_STATS, arrowReduction: 45, luck: 30 }, authentication: { kind: 'None' as const, effect: '', value: 0 } };
    const show = async (types: Array<'Ripped Certificate of Authenticity' | 'Wooden Certificate of Authenticity'>) => {
      d.ownedCertificates = types.map((type, i) => ({ id: `c${i}`, type, quantity: 1 }));
      const root = await render(<CompanionInbox data={addToInbox(d, proposeScreenItems(d, [{ source: 'panel', draft, seenAt: '2026-12-01T21:05Z' }]))} setData={() => {}} />);
      await waitFor(() => expect(root.querySelector('.verdict')?.textContent).toMatch(/^(Authenticate|Keep|Safe)(?!.*Checking)/));
      const text = root.querySelector('.verdict')!.textContent;
      await cleanup();
      return text;
    };
    expect(await show(['Wooden Certificate of Authenticity', 'Ripped Certificate of Authenticity'])).toBe('Authenticate: a Ripped certificate could put it into your best set (10% chance).');
    expect(await show(['Wooden Certificate of Authenticity'])).toBe('Authenticate: a Wooden certificate could put it into your best set, depending on the roll.');
    expect(await show([])).toMatch(/^(Keep|Safe to sell)/);
  });
});

describe('changes made automatically', () => {
  it('lists them with an Undo that puts the inventory back, and can be turned off', async () => {
    const { autoApply } = await import('../companion/autoApply');
    const d = makeEmptyData();
    d.gear = [gear('cow', 'Cow Dominus', { conditionPct: 53 })];
    const done = autoApply(addToInbox(d, proposeChanges(d, [{ entry: entry({ name: 'Cow Dominus', conditionPct: 53, price: 107011.17, source: 'history' }), count: 1 }])), NOW);
    expect(done.gear).toEqual([]);
    function Harness() {
      const [data, setData] = useState(done);
      return <><CompanionInbox data={data} setData={setData} /><output id="gear">{data.gear.map(g => g.id).join(',')}</output>
        <output id="auto">{String(data.companionInbox?.autoApply !== false)}</output></>;
    }
    const root = await render(<Harness />);
    expect(root.textContent).toContain('Done automatically');
    expect(root.textContent).toContain('Removed: Cow Dominus: sold for $107,011.17.');
    await click(button(root, 'Undo'));
    expect(root.querySelector('#gear')?.textContent).toBe('cow');
    expect(root.textContent).not.toContain('Done automatically');
    await click(root.querySelector<HTMLInputElement>('.toggleRow input')!);
    expect(root.querySelector('#auto')?.textContent).toBe('false');
  });
});

describe('things that never needed the owner', () => {
  it('lists a sale of an unrecorded copy without an Undo, and the banner counts only decisions as needing you', async () => {
    const { autoApply } = await import('../companion/autoApply');
    const { AllyBanner } = await import('../screens/Home');
    const d = makeEmptyData();
    d.gear = [gear('cow', 'Cow Dominus', { mutation: 'Gold', conditionPct: 53 })];
    const done = autoApply(addToInbox(d, proposeChanges(d, [
      { entry: entry({ name: 'Cow Dominus', conditionPct: 20, price: 500, source: 'history' }), count: 1 },
      { entry: entry({ name: 'Cow Dominus', action: 'Returned', detail: 'Unloaded to inventory', price: undefined, conditionPct: 80 }), count: 1 }
    ])), new Date().toISOString());
    const root = await render(<CompanionInbox data={done} setData={() => {}} />);
    expect(root.textContent).toContain('Cow Dominus: sold for $500 (not in your records, so nothing changed).');
    expect([...root.querySelectorAll('button')].some(b => b.textContent === 'Undo')).toBe(false);
    expect(root.querySelector('.toggleRow small')?.textContent).toContain('Each can be undone.');
    await cleanup();
    const banner = await render(<AllyBanner data={done} onOpen={() => {}} />);
    expect(banner.textContent).toBe('Ally: 1 change made automatically today · 1 new item to open in game See →');
  });
});

describe('worn set check', () => {
  it('says whether the set worn in game is the Best Set', async () => {
    const { WornCheck } = await import('../screens/Home');
    const d = makeEmptyData();
    const best = { head: gear('h', 'Cap'), back: gear('b', 'Pack'), wrist: gear('w', 'Band'), stats: { ...ZERO_STATS, luck: 170, arrowReduction: 121 } } as never;
    d.companionInbox = { proposals: [], resolved: [], worn: { luck: 164, arrowReduction: 112, seenAt: '2026-12-01T20:00Z' } };
    const off = await render(<WornCheck data={d} best={best} />);
    expect(off.textContent).toContain("You're wearing 112% Arrow · 164% Luck, not your Best Set (121% Arrow · 170% Luck). Wear Cap / Pack / Band.");
    await cleanup();
    d.companionInbox.worn = { luck: 170.4, arrowReduction: 121, seenAt: '2026-12-01T20:00Z' };
    expect((await render(<WornCheck data={d} best={best} />)).textContent).toContain("You're wearing your Best Set ✓");
  });
  it('names the exact swap when the EQUIPPED badges showed which pieces are worn', async () => {
    const { WornCheck } = await import('../screens/Home');
    const d = makeEmptyData();
    d.gear = [gear('h', 'Cap'), gear('b', 'Pack'), gear('w', 'Band'), gear('old', 'Old Hat')];
    const best = { head: d.gear[0], back: d.gear[1], wrist: d.gear[2], stats: { ...ZERO_STATS, luck: 170, arrowReduction: 121 } } as never;
    d.companionInbox = { proposals: [], resolved: [], worn: { luck: 164, arrowReduction: 112, seenAt: '2026-12-01T20:00Z' },
      wornPieces: { Head: { id: 'old', seenAt: '2026-12-01T19:00Z' } } };
    // Only the head is known: that swap is named, the rest checked.
    expect((await render(<WornCheck data={d} best={best} />)).textContent).toContain('Wear Cap instead of Old Hat, and check Pack / Band.');
    await cleanup();
    // Every piece seen since the totals: the pieces decide.
    d.companionInbox.wornPieces = { Head: { id: 'old', seenAt: '2026-12-01T20:05Z' }, Back: { id: 'b', seenAt: '2026-12-01T20:06Z' }, Wrist: { id: 'w', seenAt: '2026-12-01T20:07Z' } };
    expect((await render(<WornCheck data={d} best={best} />)).textContent).toContain('Not your Best Set: wear Cap instead of Old Hat.');
    await cleanup();
    d.companionInbox.wornPieces.Head = { id: 'h', seenAt: '2026-12-01T20:08Z' };
    expect((await render(<WornCheck data={d} best={best} />)).textContent).toContain("You're wearing your Best Set ✓");
  });
});
