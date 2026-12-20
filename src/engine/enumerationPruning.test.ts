import { describe, expect, it } from 'vitest';
import { makeInitialData } from '../defaults';
import type { AlgorithmSettings, AuthKind, GearItem, GearStats, Slot } from '../types';
import { arrowDistance, buildCompanionLoadouts, dynamicLuck, buildGearLoadouts, companionFront, compareAuctionSecondary, compareGoalStats, enumerableGear, type GearLoadoutCollection } from './gearLoadouts';
import { evaluateCombination, optimise, setRange } from './optimizer';
import { arrowBandDistance, combineStats } from './scoring';

const ZERO: GearStats = { luck:0, energy:0, tip:0, walk:0, vehicle:0, recovery:0, zone:0, arrowReduction:0, npc:0 };
function piece(id:string, slot:Slot, stats:Partial<GearStats>, effect='', value=0, kind:AuthKind='Normal', mutation?:string):GearItem {
  return { id, baseName:id, name:id, slot, stats:{...ZERO,...stats}, authenticated:!!effect,
    authentication:{kind:effect?kind:'None',effect,value}, favourite:false, createdAt:'', updatedAt:'', ...(mutation?{mutation}:{}) };
}

let seed = 11;
const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const pick = <T,>(xs:T[]) => xs[Math.floor(rand() * xs.length)];
function inventory(run:number):GearItem[] {
  const items:GearItem[] = [];
  for (const slot of ['Head','Back','Wrist'] as Slot[]) for (let i = 0; i < 6 + Math.floor(rand() * 7); i++) {
    const effect = pick(['','','','','Sunny','Raindrop','Nocturnal','Grade Re-Roll','Mutated Luck','Golden Hour','Bid Arrow Speed']);
    const kind:AuthKind = effect === 'Grade Re-Roll' ? 'Limited' : ['Mutated Luck','Golden Hour'].includes(effect) ? 'Premium' : 'Normal';
    items.push(piece(`${slot}-${run}-${i}`, slot, {
      luck:pick([0,10,10,20,40]), arrowReduction:pick([-3,0,30,30,60]), zone:pick([0,0,15]), recovery:pick([0,0,4]),
      energy:pick([0,0,20,60]), tip:pick([0,0,5]), npc:pick([0,0,6]), walk:pick([0,8])
    }, effect, effect === 'Bid Arrow Speed' ? -10 : pick([10,20]), kind, pick([undefined, undefined, 'Gold', 'Hologram'])));
  }
  return items;
}
const view = (set:GearLoadoutCollection) => Object.fromEntries(Object.entries(set).map(([name, result]) => [name, result && {
  ids:[result.head.id,result.back.id,result.wrist.id], utility:result.utility, luck:result.stats.luck, tied:[...result.tiedItemIds].sort()
}]));

describe('dominated pieces are pruned before enumeration without changing any set', () => {
  const base = makeInitialData().settings;
  const variants:Array<[string, AlgorithmSettings]> = [
    ['default', base],
    ['Luck target', {...base, goalMode:'luck', luckTarget:55}],
    ['specialists on', {...base, drinkPriority:3, gradingPriority:2, shopPriority:1, zoneWeight:0.5, recoveryWeight:0.2}],
    ['higher Arrow minimum', {...base, arrowTargetMin:150, arrowTargetMax:150}]
  ];
  for (const [label, settings] of variants) it(`matches brute force: ${label}`, () => {
    let pruned = 0;
    for (let run = 0; run < 25; run++) {
      const items = inventory(run);
      pruned += items.length - enumerableGear(items, settings, 0).length;
      expect(view(buildGearLoadouts(items, settings, 'low', 0))).toEqual(view(buildGearLoadouts(items, settings, 'low', Infinity)));
      const top = (limit:number) => optimise(items, settings, 1, limit)[0];
      expect([top(0).head.id, top(0).back.id, top(0).wrist.id]).toEqual([top(Infinity).head.id, top(Infinity).back.id, top(Infinity).wrist.id]);
    }
    expect(pruned).toBeGreaterThan(0);
  });

  for (const [label, settings] of variants) it(`companion pairs give the same sets for a changed piece: ${label}`, () => {
    let dropped = 0;
    for (let run = 0; run < 12; run++) {
      // Decimal stats check that rounding in a different order of addition cannot split a tie.
      const items = inventory(100 + run).map((g, i) => i % 3 ? g : {...g, stats:{...g.stats, luck:g.stats.luck + pick([0.1, 0.2, 0.3, 7.7])}});
      for (const slot of ['Head','Back','Wrist'] as Slot[]) {
        const others = items.filter(g => g.slot !== slot);
        const pairs = companionFront(others, slot, settings);
        const slots = (['Head','Back','Wrist'] as Slot[]).filter(s => s !== slot);
        dropped += others.filter(g => g.slot === slots[0]).length * others.filter(g => g.slot === slots[1]).length - pairs.length;
        for (const target of items.filter(g => g.slot === slot).slice(0, 3)) {
          const changed = piece(target.id, slot, {...target.stats, luck:target.stats.luck + pick([0, 0.1, 15])},
            pick(['', 'Sunny', 'Mutated Luck', 'Bid Arrow Speed']), pick([-10, 10, 20]), 'Normal', target.mutation);
          const states = ['low', 'central', 'high'] as const;
          buildCompanionLoadouts(changed, pairs, settings, [...states]).forEach((built, i) =>
            expect(view(built)).toEqual(view(buildGearLoadouts([...others, changed], settings, states[i], Infinity))));
        }
      }
    }
    expect(dropped).toBeGreaterThan(0);
  });

  for (const [label, settings] of variants) it(`auction sets equal a naive ranking of every set: ${label}`, () => {
    for (let run = 0; run < 10; run++) {
      const items = inventory(200 + run);
      const sets = items.filter(h => h.slot === 'Head').flatMap(h => items.filter(b => b.slot === 'Back').flatMap(b => items.filter(w => w.slot === 'Wrist').map(w => [h, b, w])));
      for (const state of ['central', 'high'] as const) {
        const built = buildGearLoadouts(items, settings, state, Infinity);
        for (const [key, context] of [['main', 'Neutral'], ['day', 'Day'], ['night', 'Night'], ['rain', 'Rain']] as const) {
          const ranked = sets.map(set => {
            const stats = combineStats(set);
            return { set, stats: {...stats, luck: stats.luck + dynamicLuck(set, context, state)}, key: set.map(g => g.id).join('|') };
          });
          const best = ranked.reduce((a, b) => (compareGoalStats(b.stats, a.stats, settings) || b.key.localeCompare(a.key)) < 0 ? b : a);
          const tied = new Set(ranked.filter(x => compareGoalStats(x.stats, best.stats, settings) === 0).flatMap(x => x.set.map(g => g.id)));
          const result = built[key]!;
          expect([result.head.id, result.back.id, result.wrist.id]).toEqual(best.set.map(g => g.id));
          expect(result.stats.luck).toBe(best.stats.luck);
          expect([...result.tiedItemIds].sort()).toEqual([...tied].sort());
        }
      }
    }
  });

  it('never drops an exact equal or a piece with a contextual effect', () => {
    const settings = base;
    const twin = (id:string) => piece(id, 'Head', {luck:10});
    const items = [twin('a'), twin('b'), piece('better', 'Head', {luck:20}), piece('sunny', 'Head', {luck:5}, 'Sunny', 10),
      piece('back', 'Back', {}), piece('wrist', 'Wrist', {})];
    expect(enumerableGear(items, settings, 0).map(i => i.id)).toEqual(['better', 'sunny', 'back', 'wrist']);
    expect(enumerableGear([twin('a'), twin('b'), piece('back', 'Back', {}), piece('wrist', 'Wrist', {})], settings, 0).map(i => i.id))
      .toEqual(['a', 'b', 'back', 'wrist']);
  });

  it('ranks exactly like building and sorting every set in full', () => {
    for (const settings of [base, {...base, goalMode:'luck' as const, luckTarget:45}]) for (let run = 0; run < 10; run++) {
      const items = inventory(200 + run), slot = (s:Slot) => items.filter(i => i.slot === s);
      const all = slot('Head').flatMap(h => slot('Back').flatMap(b => slot('Wrist').map(w => evaluateCombination(h, b, w, settings))));
      const key = (c:typeof all[number]) => [c.head.id, c.back.id, c.wrist.id].join('|');
      all.sort((a, b) => (settings.goalMode === 'luck' ? compareGoalStats(a.stats, b.stats, settings)
        : arrowDistance(a.stats, settings) - arrowDistance(b.stats, settings) || b.score.total - a.score.total || compareAuctionSecondary(a.stats, b.stats)) || key(a).localeCompare(key(b)));
      for (const limit of [1, 7, all.length]) expect(optimise(items, settings, limit, Infinity)).toEqual(all.slice(0, limit));
    }
  });

  it('keeps Home slider bounds exact over every set', () => {
    const settings = base;
    for (let run = 0; run < 10; run++) {
      const items = inventory(100 + run);
      const all = optimise(items, settings, items.length ** 3, Infinity);
      const best = Math.min(...all.map(c => arrowBandDistance(c.stats.arrowReduction, settings)));
      const eligible = all.filter(c => Math.abs(arrowBandDistance(c.stats.arrowReduction, settings) - best) < 1e-9).map(c => c.stats.luck);
      expect(setRange(items, settings)).toEqual({ min:Math.min(...eligible), max:Math.max(...eligible), arrow:Math.max(...all.map(c => c.stats.arrowReduction)) });
    }
  });

  it('builds every set for the full 230-piece inventory quickly', () => {
    const data = makeInitialData();
    for (const settings of [data.settings, {...data.settings, goalMode:'luck' as const, luckTarget:120}]) {
      const started = performance.now();
      const sets = buildGearLoadouts(data.gear, settings);
      optimise(data.gear, settings, 1);
      setRange(data.gear, settings);
      expect(sets.main).toBeDefined();
      expect(performance.now() - started).toBeLessThan(2500);
    }
  });
});
