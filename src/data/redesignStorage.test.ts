import { describe, expect, it } from 'vitest';
import { LOCKED_DEFAULT_SETTINGS, makeInitialData } from '../defaults';
import { exportJson, importJson, normalizeData, withCertificateTotals24 } from './storage';
import type { AppData } from '../types';
import { DECEMBER20_ROLL_IDS, DECEMBER24_ROLL_IDS, withRecordedPremiumsUsed } from './december20Rolls.testing';
import { currentGavels } from './currentGavels';
import { december24Gavel } from './december24Items';

function roll(overrides:Record<string,unknown>={}) {
  return {id:'r1',date:'2026-10-20T10:00:00.000Z',certificateType:'Normal Certificate of Authenticity',itemId:'x',itemName:'Old Cap',slot:'Head',
    previousAuthentication:'',previousValue:0,newAuthentication:'Luck',newValue:12,improvedBestSet:true,bestScoreBefore:100,bestScoreAfter:112,
    certificateInventoryType:'Wooden Certificate of Authenticity',...overrides};
}
function backupWith(rows:unknown[]):string {
  const d=makeInitialData() as unknown as Record<string,unknown>;
  d.rollLog=rows;
  return JSON.stringify(d);
}

describe('settings policy 2.3',()=>{
  it('replaces every older optimiser setting with the fixed policy, once',()=>{
    for(const old of [
      {...LOCKED_DEFAULT_SETTINGS,version:'2.0',arrowWeight:.8,arrowSweetSpot:75},
      {...LOCKED_DEFAULT_SETTINGS,version:'2.2',luckWeight:1.37,zoneWeight:.65,energyWeight:0,arrowTargetMin:72,drinkPriority:8}
    ]){
      const d=makeInitialData();d.settings=old as unknown as AppData['settings'];
      expect(normalizeData({...d,schemaVersion:20} as never).settings).toEqual(LOCKED_DEFAULT_SETTINGS);
    }
  });
  it('resets every same-version algorithm field without changing inventory or history',()=>{
    const d=makeInitialData();
    for(const key of Object.keys(d.settings) as Array<keyof typeof d.settings>){
      if(!['version','arrowTargetMin','arrowTargetMax','goldenHourLuck','droughtbreakerStacks','intermissionLuck'].includes(key))(d.settings[key] as number)=123;
    }
    d.rollLog=[roll() as AppData['rollLog'][number]];
    const reloaded=normalizeData(structuredClone(d));
    expect(reloaded.settings).toEqual(LOCKED_DEFAULT_SETTINGS);
    expect({...reloaded,settings:d.settings}).toEqual(d);
  });
  it('has no specialist sets and uses the Arrow minimum and Energy policy',()=>{
    expect(LOCKED_DEFAULT_SETTINGS).toMatchObject({version:'2.3',arrowPolicy:'minimum',arrowTargetMin:120,arrowTargetMax:120,energyWeight:0,zoneWeight:0,drinkPriority:0,gradingPriority:0,shopPriority:0});
  });
});

describe('reload and backups',()=>{
  it('preserves inventory, certificates and history while restoring fixed settings on reload',()=>{
    const d=makeInitialData();
    d.settings={...d.settings,zoneWeight:.61,shopPriority:9};
    d.rollLog=[roll() as AppData['rollLog'][number]];
    const reloaded=normalizeData(JSON.parse(exportJson(d)));
    expect(reloaded.gear).toEqual(d.gear);
    expect(reloaded.ownedCertificates).toEqual(d.ownedCertificates);
    expect(reloaded.settings).toEqual(LOCKED_DEFAULT_SETTINGS);
    expect(reloaded.rollLog).toEqual(d.rollLog);
    expect(reloaded.trophies).toEqual(d.trophies);
  });
  it('restores the fixed policy from a same-version backup with custom algorithm values',()=>{
    const d=makeInitialData();
    d.settings={...d.settings,luckWeight:2.5,zoneWeight:.65,drinkPriority:0};
    const restored=importJson(exportJson(d));
    expect(restored.settings).toEqual(LOCKED_DEFAULT_SETTINGS);
    expect(restored.gear).toEqual(d.gear);
  });
});

describe('P2: JSON roll history is validated and normalised on restore',()=>{
  it('converts numeric strings to numbers so accepted rows can render',()=>{
    const restored=importJson(backupWith([roll({previousValue:'0',newValue:'12.5',bestScoreBefore:'100',bestScoreAfter:'112',certificateGradeStars:'2'})]));
    const r=restored.rollLog[0];
    expect(typeof r.newValue).toBe('number');
    expect(r.newValue).toBe(12.5);
    expect(r.bestScoreBefore.toFixed(2)).toBe('100.00');
    expect(r.certificateGradeStars).toBe(2);
  });
  it.each([
    ['non-numeric score',{bestScoreBefore:'abc'}],
    ['empty-string value',{newValue:''}],
    ['object value',{newValue:{}}],
    ['missing outcome',{newAuthentication:undefined}],
    ['numeric outcome',{newAuthentication:5}],
    ['invalid slot',{slot:'Leg'}],
    ['unknown certificate type',{certificateType:'Gold Certificate',certificateInventoryType:undefined}],
    ['fractional grade',{certificateGradeStars:1.5}],
    ['bad warnings',{modelWarnings:'oops'}],
    ['bad stat deltas',{observedStatDeltas:{luck:'5'}}]
  ])('rejects %s',(_label,overrides)=>{
    expect(()=>importJson(backupWith([roll(overrides)]))).toThrow(/Roll log row 1/);
  });
  it('rejects a non-object row',()=>{
    expect(()=>importJson(backupWith(['nope']))).toThrow(/Roll log row 1/);
  });
  it('keeps malformed stored history renderable on startup instead of refusing to load',()=>{
    const d=makeInitialData() as unknown as Record<string,unknown>;
    d.rollLog=[roll({bestScoreBefore:'abc',newValue:'7'})];
    const loaded=normalizeData(d as unknown as AppData);
    expect(loaded.rollLog).toHaveLength(1);
    expect(loaded.rollLog[0].newValue).toBe(7);
    expect(loaded.rollLog[0].bestScoreBefore.toFixed(2)).toBe('0.00');
  });
});

describe('schema 23 accessory migration',()=>{
  function schema14(){
    const d=makeInitialData() as unknown as Record<string,unknown> & AppData;
    (d as unknown as {schemaVersion:number}).schemaVersion=14;
    return d;
  }
  it('reconciles accessories once while retaining certificates, Gavels and history',()=>{
    const d=schema14();
    const fresh=makeInitialData();
    // A schema-14 store: an old 22-item list with a favourite and a roll on a kept item,
    // plus records that are no longer owned.
    const kept={...fresh.gear.find(g=>g.baseName==='Reactor Fedora')!,id:'my-cow',favourite:true,createdAt:'2026-10-01T00:00:00.000Z'};
    const gone={...fresh.gear[0],id:'sold',baseName:'Sold Hat',name:'Sold Hat'};
    d.gear=[kept,gone];
    d.ownedCertificates=[{id:'my-cert',type:'Limited Certificate of Authenticity',quantity:1,displayedValue:6291,gradeStars:2},
      {id:'used-cert',type:'Wooden Certificate of Authenticity',quantity:1,displayedValue:56,gradeStars:1}];
    d.trophies=[{id:'my-gem',name:'Gem +194%',modifiers:[{mutation:'Gem',boostPct:194}],favourite:true,createdAt:'',updatedAt:''},
      {id:'second-huge',name:'x',modifiers:[{mutation:'Huge',boostPct:188},{mutation:'Chrome',boostPct:24}],favourite:false,createdAt:'',updatedAt:''},
      {id:'third-huge',name:'x',modifiers:[{mutation:'Huge',boostPct:188},{mutation:'Chrome',boostPct:24}],favourite:false,createdAt:'',updatedAt:''}];
    d.settings={...d.settings,zoneWeight:.61};
    d.rollLog=[roll({itemId:'my-cow'}) as AppData['rollLog'][number]];
    Object.assign(d,{vehicleParts:[{id:'p'}],trailers:[{id:'t'}],vehicleProfile:{name:'Truck'},vehicleSettings:{speedWeight:1}});

    const migrated=normalizeData(d);
    expect(migrated.schemaVersion).toBe(29);
    expect(migrated.gear).toHaveLength(232);
    const cow=migrated.gear.find(g=>g.baseName==='Reactor Fedora')!;
    expect(cow).toMatchObject({id:'my-cow',favourite:true,createdAt:'2026-10-01T00:00:00.000Z'});
    expect(migrated.gear.some(g=>g.id==='sold')).toBe(false);
    expect(migrated.ownedCertificates).toEqual(withRecordedPremiumsUsed(withCertificateTotals24(d.ownedCertificates))); // only the schema-24 totals and the schema-26/29 rolls change them
    expect(migrated.ownedCertificates.some(c=>c.id==='my-cert')).toBe(true);
    expect(migrated.ownedCertificates.some(c=>c.id==='used-cert')).toBe(true);
    expect(migrated.trophies).toEqual([...currentGavels(),december24Gavel()]); // schema 27: the owner's complete gavels of 21 Dec 2026 replace older lists; schema 28 adds the Rainbow 153
    expect(migrated.settings).toEqual(LOCKED_DEFAULT_SETTINGS);
    expect(migrated.rollLog.slice(0,d.rollLog.length)).toEqual(d.rollLog);
    expect(migrated.rollLog.slice(d.rollLog.length).map(r=>r.id)).toEqual([...DECEMBER20_ROLL_IDS,...DECEMBER24_ROLL_IDS]);
    for(const key of ['vehicleParts','trailers','vehicleProfile','vehicleSettings'])expect(key in migrated).toBe(false);

    // Saved as schema 23: later edits are kept, never re-seeded.
    const edited={...migrated,gear:migrated.gear.slice(1),trophies:migrated.trophies.slice(1),ownedCertificates:[]};
    const reloaded=normalizeData(JSON.parse(exportJson(edited)));
    expect(reloaded.gear).toHaveLength(231);
    expect(reloaded.trophies).toHaveLength(14);
    expect(reloaded.ownedCertificates).toEqual([]);
  });
  it('takes the screenshot authentication but keeps stored detail for the same one',()=>{
    const d=schema14();
    const fresh=makeInitialData();
    const fedora={...fresh.gear.find(g=>g.baseName==='Reactor Fedora')!,id:'fedora'};
    const wrist={...fresh.gear.find(g=>g.baseName==='Jellyfish Wristband')!,id:'wrist'};
    wrist.authentication={kind:'Premium',effect:'Club Pact',value:4};
    d.gear=[fedora,wrist];
    const migrated=normalizeData(d);
    expect(migrated.gear.find(g=>g.id==='fedora')!.authentication).toMatchObject({effect:'Mutated Luck'});
    expect(migrated.gear.find(g=>g.id==='wrist')!.authentication).toEqual({kind:'Normal',effect:'Energy Drink Time',value:24});
  });
  it('keeps a restored backup\'s own inventory',()=>{
    const d=schema14();
    d.gear=d.gear.slice(0,3);d.trophies=d.trophies.slice(0,2);d.ownedCertificates=d.ownedCertificates.slice(0,1);
    const restored=importJson(exportJson(d));
    expect(restored.gear).toHaveLength(3);
    expect(restored.trophies).toHaveLength(2);
    expect(restored.ownedCertificates).toHaveLength(1);
  });
});

describe('review: startup coercion keeps every stored roll field',()=>{
  it('preserves evidence fields and does not relabel an unknown certificate type',()=>{
    const d=makeInitialData() as unknown as Record<string,unknown>;
    d.rollLog=[roll({modelWarnings:[null,'kept'],normalizedRollPosition:.4,observedStatDeltas:{luck:12},certificateType:'Future Certificate',certificateInventoryType:undefined,customField:'x'})];
    const loaded=normalizeData(d as unknown as AppData).rollLog[0] as unknown as Record<string,unknown>;
    expect(loaded.normalizedRollPosition).toBe(.4);
    expect(loaded.observedStatDeltas).toEqual({luck:12});
    expect(loaded.modelWarnings).toEqual(['kept']);
    expect(loaded.certificateType).toBe('Future Certificate');
    expect(loaded.customField).toBe('x');
    expect(loaded.newValue).toBe(12);
  });
});
