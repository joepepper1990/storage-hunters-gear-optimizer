import { makeDecember20Gear, reconcileCurrentGear, reconcileSevenAccessories } from './currentCollection';
import { currentLooseCharms, reconcileCurrentGavels } from './currentGavels';
import { validateStatDeltas } from './statDeltas';
import { DEFAULT_TROPHY_SETTINGS, makeDefaultAuthModel, makeInitialData, LOCKED_DEFAULT_SETTINGS } from '../defaults';
import { applyDecember20Rolls } from './december20Rolls';
import { appendDecember24Items } from './december24Items';
import { applyDecember24Rolls } from './december24Rolls';
import { canonicalEffect, currentPool } from '../authentication';
import { withCertificateTotals24 } from './certificateTotals';
import { RESOLVED_LIMIT } from '../companion/historyChanges';
import { APPLIED_LIMIT } from '../companion/autoApply';
import { ARROW_MINIMUM } from '../engine/arrowMinimum';
import { ITEM_LOCATIONS, type AppData, type CertificateRollLog, type GavelTrophy, type GearItem, type ItemLocation, type TrophyOptimiserSettings } from '../types';
import { generateGearName, generateTrophyName, inferBaseName } from '../naming';

const DB_NAME = 'storage-hunters-gear-optimizer';
const STORE = 'app';
const KEY = 'data';
const MIRROR_KEY = 'storage-hunters-gear-optimizer:emergency-mirror';
const REPLACED_KEY = 'storage-hunters-gear-optimizer:replaced-copy';
const STORAGE_ENVELOPE_VERSION = 1;
let capturedHead: StoredSnapshot | undefined;
let committedHead: StoredSnapshot | undefined;
let ignoredMirrorToken: string | undefined;
let captures = new WeakMap<AppData, CapturedSnapshot>();
let localSnapshots = new Set<string>();
let saveChain: Promise<void> = Promise.resolve();

interface StoredEnvelope {
  storageEnvelopeVersion: 1;
  savedAt: number;
  revision?: number;
  snapshotId?: string;
  ancestorTokens?: string[];
  data: AppData;
}
export interface StoredSnapshot {
  savedAt: number;
  revision?: number;
  snapshotId?: string;
  ancestorTokens?: string[];
  data: AppData;
}

function decodeStoredSnapshot(value:unknown):StoredSnapshot|undefined {
  if(!value||typeof value!=='object')return undefined;
  const raw=value as any;
  if(raw.storageEnvelopeVersion===STORAGE_ENVELOPE_VERSION&&raw.data&&typeof raw.savedAt==='number'){
    return {savedAt:Number.isFinite(raw.savedAt)?raw.savedAt:0,revision:Number.isSafeInteger(raw.revision)&&raw.revision>0?raw.revision:0,snapshotId:typeof raw.snapshotId==='string'?raw.snapshotId:undefined,ancestorTokens:Array.isArray(raw.ancestorTokens)?raw.ancestorTokens.filter((token:unknown)=>typeof token==='string'):undefined,data:raw.data as AppData};
  }
  if(Array.isArray(raw.gear))return {savedAt:0,data:raw as AppData};
  return undefined;
}

export function selectNewestStoredSnapshot(a?:StoredSnapshot,b?:StoredSnapshot):StoredSnapshot|undefined {
  if(!a)return b;
  if(!b)return a;
  if(a.revision&&b.revision){
    if(a.revision!==b.revision)return b.revision>a.revision?b:a;
    // Two writers can capture the same parent. On a revision tie keep the first
    // source (IndexedDB at startup), rather than promoting a stale mirror by clock.
    if(a.snapshotId!==b.snapshotId)return a;
  }
  return b.savedAt>a.savedAt?b:a;
}

// Snapshot IDs prove ancestry across tabs. Legacy envelopes receive a content token
// so a new mirror can also prove which pre-provenance record it was edited from.
function snapshotToken(snapshot:StoredSnapshot):string {
  if(snapshot.snapshotId)return `id:${snapshot.snapshotId}`;
  const text=JSON.stringify(snapshot.data);
  let a=2166136261,b=2246822519;
  for(let i=0;i<text.length;i++){
    a=Math.imul(a^text.charCodeAt(i),16777619);
    b=Math.imul(b^text.charCodeAt(i),3266489917);
  }
  return `legacy:${snapshot.revision??0}:${snapshot.savedAt}:${text.length}:${a>>>0}:${b>>>0}`;
}

function selectRecoverySnapshot(indexed?:StoredSnapshot,mirror?:StoredSnapshot):StoredSnapshot|undefined {
  if(!indexed||!mirror)return indexed??mirror;
  if(sameSnapshot(indexed,mirror))return indexed;
  // Preserve historical recovery ordering for two old-format records. Every new
  // mirror must prove descent from the actual committed record, regardless of revision.
  if(!indexed.snapshotId&&!mirror.snapshotId&&!indexed.ancestorTokens&&!mirror.ancestorTokens)return selectNewestStoredSnapshot(indexed,mirror);
  if(mirror.ancestorTokens?.includes(snapshotToken(indexed)))return selectNewestStoredSnapshot(indexed,mirror);
  return indexed;
}

export async function loadData(): Promise<AppData> {
  let indexedDbError: unknown;
  let indexed:StoredSnapshot|undefined;
  // Phones sometimes fail to open IndexedDB on the first try; one retry avoids falling
  // back to an older emergency copy by accident.
  for (let attempt = 0; attempt < 2 && !indexed; attempt++) {
    try {
      const db = await openDb();
      const value = await request<unknown>(db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY));
      db.close();
      indexed=decodeStoredSnapshot(value);
      indexedDbError=undefined;
      break;
    } catch (error) {
      indexedDbError = error;
    }
  }

  const mirror=loadEmergencyMirror();
  const selected=selectRecoverySnapshot(indexed,mirror);
  ignoredMirrorToken=selected===indexed&&mirror&&indexed&&!sameSnapshot(indexed,mirror)?snapshotToken(mirror):undefined;
  committedHead=indexed;
  capturedHead=selected;
  captures=new WeakMap();
  localSnapshots=new Set();
  if(selected)return normalizeData(selected.data);
  if(indexedDbError)throw new Error(`Unable to open local gear storage and no emergency mirror was available: ${errorMessage(indexedDbError)}`);
  return makeInitialData();
}

/** Saves this window's data as the newest version. Kept for the fallback banner button. */
export function keepThisWindow(data: AppData): Promise<void> {
  return saveData(data);
}

/** The data another copy of the app had saved before this window's data replaced it. */
export function replacedCopy():{savedAt:number;data:AppData}|undefined {
  try {
    const raw=JSON.parse(localStorage.getItem(REPLACED_KEY)??'null');
    return raw&&raw.data&&Array.isArray(raw.data.gear)?{savedAt:Number(raw.savedAt)||0,data:raw.data as AppData}:undefined;
  } catch { return undefined; }
}

export function clearReplacedCopy():void {
  try { localStorage.removeItem(REPLACED_KEY); } catch { /* nothing to clear */ }
}

export class StorageConflictError extends Error {
  constructor() { super('Another tab saved newer data. Download a backup of this tab before reloading.'); this.name='StorageConflictError'; }
}

interface CapturedSnapshot { envelope: StoredEnvelope; base?: StoredSnapshot }

// Capture provenance before queuing. Never rebase an old in-memory inventory on a
// newer mirror observed at write/pagehide time: that would turn stale data into a winner.
function captureSnapshot(data: AppData, savedAt=Date.now()): CapturedSnapshot {
  const existing=captures.get(data);
  if(existing)return existing;
  let ancestorTokens=capturedHead?[snapshotToken(capturedHead),...(capturedHead.ancestorTokens??[])]:[];
  // Once an ancestor commits, older ancestry is no longer needed by future edits.
  const committedIndex=committedHead?ancestorTokens.indexOf(snapshotToken(committedHead)):-1;
  if(committedIndex>=0)ancestorTokens=ancestorTokens.slice(0,committedIndex+1);
  const envelope:StoredEnvelope={storageEnvelopeVersion:STORAGE_ENVELOPE_VERSION,savedAt,
    revision:(capturedHead?.revision??0)+1,snapshotId:crypto.randomUUID(),ancestorTokens,data:structuredClone(data)};
  const captured={envelope,base:capturedHead};
  captures.set(data,captured);
  capturedHead=envelope;
  localSnapshots.add(envelope.snapshotId!);
  return captured;
}

function sameSnapshot(a:StoredSnapshot,b:StoredSnapshot):boolean {
  if(a.snapshotId||b.snapshotId)return a.snapshotId===b.snapshotId;
  return snapshotToken(a)===snapshotToken(b);
}

/**
 * The window in use always wins. A stored snapshot that is not part of this window's own
 * history (another copy of the app saved it, or an old copy was left behind) is kept once
 * as the replaced copy, then recorded as an ancestor of this window's snapshot, which gets a
 * higher revision so every later reader picks it. Nothing is refused and nothing is lost.
 */
function supersede(current:StoredSnapshot|undefined,captured:CapturedSnapshot,mirror=false):void {
  if(!current)return;
  if(mirror&&snapshotToken(current)===ignoredMirrorToken)return;
  const token=snapshotToken(current),envelope=captured.envelope;
  if(envelope.ancestorTokens?.includes(token))return;
  if(current.snapshotId&&(localSnapshots.has(current.snapshotId)||current.snapshotId===envelope.snapshotId))return;
  if(captured.base&&sameSnapshot(current,captured.base))return;
  try { localStorage.setItem(REPLACED_KEY,JSON.stringify({savedAt:current.savedAt||Date.now(),data:current.data})); }
  catch { /* a full storage must not stop this window's save */ }
  envelope.ancestorTokens=[token,...(envelope.ancestorTokens??[])];
  envelope.revision=Math.max(envelope.revision??0,(current.revision??0)+1);
}

/** A later snapshot this window itself wrote (a pagehide save) must not be overwritten by an older queued one. */
function ownNewer(current:StoredSnapshot|undefined,envelope:StoredEnvelope):boolean {
  return Boolean(current?.snapshotId&&current.snapshotId!==envelope.snapshotId&&localSnapshots.has(current.snapshotId)
    &&selectNewestStoredSnapshot(envelope,current)===current);
}

/** Serialise local writes and compare the captured parent within the IDB write transaction. */
export async function saveData(data: AppData): Promise<void> {
  const captured=captureSnapshot(data);
  saveChain=saveChain.catch(()=>undefined).then(()=>writeSnapshot(captured));
  return saveChain;
}

async function writeSnapshot(captured:CapturedSnapshot):Promise<void> {
  const {envelope}=captured;
  let wroteIndexed=false;
  let idbSaved=false, mirrorSaved=false;
  let idbError:unknown;
  try {
    const db=await openDb();
    try {
      const transaction=db.transaction(STORE,'readwrite');
      await new Promise<void>((resolve,reject)=>{
        transaction.oncomplete=()=>resolve();
        transaction.onabort=()=>reject(transaction.error??new Error('IndexedDB transaction aborted.'));
        transaction.onerror=()=>reject(transaction.error??new Error('IndexedDB transaction failed.'));
        const store=transaction.objectStore(STORE);
        const read=store.get(KEY);
        read.onerror=()=>reject(read.error??new Error('IndexedDB read failed.'));
        read.onsuccess=()=>{
          try {
            const indexed=decodeStoredSnapshot(read.result),mirror=loadEmergencyMirror();
            supersede(indexed,captured);
            supersede(mirror,captured,true);
            const current=selectNewestStoredSnapshot(indexed,mirror&&snapshotToken(mirror)!==ignoredMirrorToken?mirror:undefined);
            // A later local pagehide already protected a queued edit; keep it newer.
            if(ownNewer(current,envelope)){resolve();return;}
            store.put(envelope,KEY);
            wroteIndexed=true;
          } catch(error) { reject(error); }
        };
      });
      idbSaved=true;
      if(wroteIndexed)committedHead=envelope;
    } finally {db.close();}
  } catch(error) {
    if(error instanceof StorageConflictError)throw error;
    idbError=error;
  }
  try {
    const current=loadEmergencyMirror();
    supersede(current,captured,true);
    if(!ownNewer(current,envelope))writeEmergencyMirror(envelope);
    mirrorSaved=true;
  } catch(error) {
    if(error instanceof StorageConflictError)throw error;
    // Quota failure is safe when the IndexedDB transaction committed.
  }
  if(!idbSaved&&!mirrorSaved)throw new Error(`Local autosave failed: ${errorMessage(idbError)}`);
}

/** Synchronous recovery preserves capture-time lineage, including current unsaved edits. */
export function saveEmergencyMirror(data: AppData,savedAt=Date.now()):void {
  const captured=captureSnapshot(data,savedAt);
  const current=loadEmergencyMirror();
  supersede(current,captured,true);
  if(!ownNewer(current,captured.envelope))writeEmergencyMirror(captured.envelope);
}

/** Calls back when another window of this app saves. Returns an unsubscribe function. */
export function onSavedElsewhere(callback:()=>void):()=>void {
  if(typeof window==='undefined')return ()=>{};
  const listener=(event:StorageEvent)=>{
    if(event.key!==MIRROR_KEY||!event.newValue)return;
    // Some browsers report a page's own writes back to it; those are not another copy's save.
    try { const id=JSON.parse(event.newValue)?.snapshotId; if(typeof id==='string'&&localSnapshots.has(id))return; } catch { /* treat as foreign */ }
    callback();
  };
  window.addEventListener('storage',listener);
  return ()=>window.removeEventListener('storage',listener);
}

function writeEmergencyMirror(envelope:StoredEnvelope):void {
  localStorage.setItem(MIRROR_KEY,JSON.stringify(envelope));
}

function loadEmergencyMirror(): StoredSnapshot | undefined {
  try {
    const text = localStorage.getItem(MIRROR_KEY);
    if (!text) return undefined;
    return decodeStoredSnapshot(JSON.parse(text));
  } catch {
    return undefined;
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function request<T = unknown>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
}

export { CERTIFICATE_TOTALS_24, withCertificateTotals24 } from './certificateTotals';

export function normalizeData(raw: AppData, options: { preserveInventory?: boolean } = {}): AppData {
  const initialAuthModel = makeDefaultAuthModel();
  const preserveInventory = options.preserveInventory === true;
  // Schema 22 replaces accessories once using the complete 80-copy evidence.
  // No new complete certificate/gavel/charm inventory was supplied: preserve those
  // records even when loading an older store. Explicit restores retain their gear,
  // and are marked current so subsequent reloads cannot reseed them.
  const storedGear = Array.isArray(raw?.gear) ? raw.gear.map(normalizeItem) : [];
  const storedCertificates = Array.isArray(raw?.ownedCertificates) ? raw.ownedCertificates.map(normalizeOwnedCertificate) : [];
  const storedTrophies = Array.isArray(raw?.trophies) ? raw.trophies.map(normalizeTrophy) : [];
  // Schema 24: the owner's certificate totals of 20 Dec 2026, once ("paper" is Ripped).
  const certificates = !preserveInventory && !(Number(raw?.schemaVersion) >= 24) ? withCertificateTotals24(storedCertificates) : storedCertificates;
  const snapshotGear = !preserveInventory && !(Number(raw?.schemaVersion) >= 22)
    ? reconcileCurrentGear(storedGear) : storedGear;
  const gear24 = !preserveInventory && !(Number(raw?.schemaVersion) >= 23) ? reconcileSevenAccessories(snapshotGear) : snapshotGear;
  // Schema 25: the owner's complete gear of 20 Dec 2026 replaces the records once; matched copies keep
  // their identity, stars, condition and place. Pieces not in it are no longer owned (owner confirmed).
  const gavels27 = !preserveInventory && !(Number(raw?.schemaVersion) >= 27);
  const data: AppData = {
    schemaVersion: 29,
    gear: !preserveInventory && !(Number(raw?.schemaVersion) >= 25) ? makeDecember20Gear(gear24) : gear24,
    settings: normalizeSettings(raw?.settings,Number(raw?.schemaVersion)>=21),
    authModel: canonicaliseAuthModel(normalizeAuthModel(raw?.authModel, initialAuthModel, Number(raw?.schemaVersion ?? 0)), initialAuthModel),
    rollLog: Array.isArray(raw?.rollLog) ? raw.rollLog.map((roll, index) => canonicalRoll(preserveInventory ? normalizeRollLog(roll, index) : coerceStoredRollLog(roll, index))) : [],
    ownedCertificates: certificates,
    theme: raw?.theme ?? 'system',
    // Schema 27: the owner's complete gavels and charms of 21 Dec 2026, and five placed gavels, once.
    trophies: gavels27 ? reconcileCurrentGavels(storedTrophies) : storedTrophies,
    looseCharms: gavels27 ? currentLooseCharms() : raw?.looseCharms??[],
    trophySettings: gavels27 ? { ...normalizeTrophySettings(raw?.trophySettings,Number(raw?.schemaVersion)<6), maxActive: 5 } : normalizeTrophySettings(raw?.trophySettings,Number(raw?.schemaVersion)<6),
    gradeObservations: Array.isArray(raw?.gradeObservations) ? raw.gradeObservations.filter(validGradeObservation) : [],
    ...normalizeCompanionInbox(raw?.companionInbox),
    ...normalizeApprovedFindings(raw?.approvedFindings)
  };
  // Schema 26: the owner's two Premium certificate rolls of 20 Dec 2026, recorded once.
  const rolled = !preserveInventory && !(Number(raw?.schemaVersion) >= 26) ? applyDecember20Rolls(data) : data;
  // Schema 28: the owner's new Crypto Necklace, Gingerbread Dominus and Rainbow 153 gavel of 24 Dec 2026, once.
  const added = !preserveInventory && !(Number(raw?.schemaVersion) >= 28) ? appendDecember24Items(rolled) : rolled;
  // Schema 29: the owner's Premium roll of 24 Dec 2026 (Mutated Luck on the Gingerbread Dominus), once.
  return !preserveInventory && !(Number(raw?.schemaVersion) >= 29) ? applyDecember24Rolls(added) : added;
}

/** Keeps only well-formed approvals; absent until the owner uses a finding. */
function normalizeApprovedFindings(raw: unknown): Pick<AppData, 'approvedFindings'> {
  if (!Array.isArray(raw)) return {};
  const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const range = (b: unknown) => b && typeof b === 'object' ? Object.fromEntries((['min', 'max'] as const).flatMap(k => num((b as Record<string, unknown>)[k]) ? [[k, (b as Record<string, number>)[k]]] : [])) : undefined;
  const approved = raw.flatMap((a): NonNullable<AppData['approvedFindings']> => {
    if (!a || typeof a.id !== 'string' || typeof a.approvedAt !== 'string' || !num(a.samples)) return [];
    const perStar = num(a.perStar) && a.perStar > 0 && a.perStar < 1 ? { perStar: a.perStar } : {};
    const rows = Array.isArray(a.rows) ? a.rows.filter((r: { id?: unknown; min?: unknown; max?: unknown; before?: unknown }) => r && typeof r.id === 'string' && num(r.min) && num(r.max) && range(r.before))
      .map((r: { id: string; min: number; max: number; before: unknown }) => ({ id: r.id, min: r.min, max: r.max, before: range(r.before)! })) : [];
    if (!('perStar' in perStar) && !rows.length) return [];
    return [{ id: a.id, approvedAt: a.approvedAt, samples: a.samples, ...perStar, ...(rows.length ? { rows } : {}) }];
  });
  return approved.length ? { approvedFindings: approved } : {};
}

/** Keeps only well-formed proposals; the inbox is optional and absent until the companion writes it. */
function normalizeCompanionInbox(raw: AppData['companionInbox'] | undefined): Pick<AppData, 'companionInbox'> {
  if (!raw || typeof raw !== 'object') return {};
  const kinds = ['remove', 'grade', 'new-item', 'item', 'authenticate', 'move'], targets = ['gear', 'gavel', 'charm', 'certificate'], statuses = ['matched', 'ambiguous', 'not-owned', 'needs-slot'];
  const proposals = Array.isArray(raw.proposals) ? raw.proposals.filter(p => p && typeof p.id === 'string' && kinds.includes(p.kind)
    && targets.includes(p.target) && statuses.includes(p.status) && Array.isArray(p.candidateIds) && p.candidateIds.every(c => typeof c === 'string')
    && typeof p.summary === 'string' && p.entry && typeof p.entry.name === 'string' && typeof p.entry.utcMinute === 'string'
    && (p.kind !== 'item' || (p.draft && (p.draft.kind === 'gear' || p.draft.kind === 'gavel')))) : [];
  const resolved = Array.isArray(raw.resolved) ? raw.resolved.filter((id): id is string => typeof id === 'string').slice(-RESOLVED_LIMIT) : [];
  const applied = Array.isArray(raw.applied) ? raw.applied.filter(a => a && typeof a.id === 'string' && typeof a.summary === 'string' && typeof a.at === 'string'
    && a.undo && typeof a.undo === 'object' && a.undo.collections && typeof a.undo.collections === 'object'
    && Object.values(a.undo.collections).every(c => c && Array.isArray(c.before) && Array.isArray(c.added))).slice(-APPLIED_LIMIT) : [];
  const autoApply = raw.autoApply === false ? { autoApply: false } : {};
  const w = raw.worn;
  const worn = w && Number.isFinite(w.luck) && Number.isFinite(w.arrowReduction) && typeof w.seenAt === 'string' ? { worn: { luck: w.luck, arrowReduction: w.arrowReduction, seenAt: w.seenAt } } : {};
  const pieces = Object.fromEntries((['Head', 'Back', 'Wrist'] as const).flatMap(slot => {
    const p = raw.wornPieces?.[slot];
    return p && typeof p.id === 'string' && typeof p.seenAt === 'string' ? [[slot, { id: p.id, seenAt: p.seenAt }]] : [];
  }));
  const wornPieces = Object.keys(pieces).length ? { wornPieces: pieces } : {};
  return proposals.length || resolved.length || applied.length || raw.autoApply === false || 'worn' in worn || 'wornPieces' in wornPieces
    ? { companionInbox: { proposals, resolved, ...(applied.length ? { applied } : {}), ...autoApply, ...worn, ...wornPieces } } : {};
}



function normalizeTrophy(item: GavelTrophy): GavelTrophy {
  const now = new Date().toISOString();
  const modifiers = Array.isArray(item?.modifiers) ? item.modifiers
    .filter(m => m && typeof m.mutation === 'string' && m.mutation.trim())
    .slice(0, 3)
    .map(m => ({ mutation: m.mutation.trim(), boostPct: Math.max(0, finite(m.boostPct)) })) : [];
  return {
    id: item?.id || crypto.randomUUID(),
    name: item?.name || generateTrophyName(modifiers),
    charm: item?.charm,
    ...(ITEM_LOCATIONS.includes(item?.location as ItemLocation) ? { location: item.location } : {}),
    displayedValue: item?.displayedValue,
    modifiers,
    conditionPct: conditionOrUndefined(item?.conditionPct),
    ...gradeOf(item?.gradeStars),
    favourite: Boolean(item?.favourite),
    createdAt: item?.createdAt || now,
    updatedAt: item?.updatedAt || now
  };
}

function normalizeTrophySettings(raw: Partial<TrophyOptimiserSettings> | undefined,upgradeOldWet=false): TrophyOptimiserSettings {
  const defaults = structuredClone(DEFAULT_TROPHY_SETTINGS);
  const maxActive = [3, 4, 5].includes(Number(raw?.maxActive)) ? Number(raw?.maxActive) : 5; // 5 placed gavels (owner, 21 Dec 2026).
  const supplied = Array.isArray(raw?.mutationWeights) ? raw.mutationWeights : [];
  const merged = new Map(defaults.mutationWeights.map(w => [w.mutation, w]));
  for (const w of supplied) {
    if (!w || typeof w.mutation !== 'string' || !w.mutation.trim()) continue;
    const name = w.mutation.trim();
    const current = merged.get(name);
    merged.set(name, {
      mutation: name,
      multiplier: Math.max(0,finite(upgradeOldWet && name==='Wet' && Number(w.multiplier)===1.4 ? 6 : (w.multiplier ?? current?.multiplier ?? 0))),
      enabled: w.enabled ?? current?.enabled ?? true,
      confidence: ['Confirmed','Community','Uncertain'].includes(String(w.confidence)) ? w.confidence as any : current?.confidence ?? 'Uncertain'
    });
  }
  return { maxActive, mutationWeights: [...merged.values()] };
}

function normalizeAuthModel(raw: AppData['authModel'] | undefined, defaults: AppData['authModel'], schemaVersion=0): AppData['authModel'] {
  const supplied = Array.isArray(raw) ? raw.map(entry => ({
    ...entry,
    observedValues: Array.isArray(entry.observedValues) ? [...entry.observedValues] : []
  })) : [];

  const migrated = supplied.flatMap(entry=>{
    if(schemaVersion>=11 || entry.certificateInventoryType) return [entry];
    if(entry.certificateType==='Normal Certificate of Authenticity'){
      return [{
        ...entry,
        certificateInventoryType:'Wooden Certificate of Authenticity' as const,
        // Schema-10 HIGH/LOW values represented the old invented basic/exclusive weighting.
        // Reset current built-in rows to a neutral prior while retaining custom rows and observations.
        assumedLikelihoodClass:['Normal numeric','Slot-exclusive'].includes(entry.category)?'MEDIUM' as const:entry.assumedLikelihoodClass
      }];
    }
    if(entry.certificateType==='Premium Certificate of Authenticity')return [{...entry,certificateInventoryType:'Premium Certificate of Authenticity' as const}];
    if(entry.certificateType==='Limited Certificate of Authenticity')return [{...entry,certificateInventoryType:'Limited Certificate of Authenticity' as const}];
    return [entry];
  });

  const key=(entry:AppData['authModel'][number])=>`${entry.certificateInventoryType??'legacy'}|${entry.certificateType}|${entry.slot}|${entry.outcome}`;
  const defaultsByKey=new Map(defaults.map(entry=>[key(entry),entry]));
  const out=migrated.map(entry=>{
    if(schemaVersion>=11)return entry;
    const fallback=defaultsByKey.get(key(entry));
    if(!fallback)return entry;
    const oldBuiltIn=['Normal numeric','Slot-exclusive','Premium perk — community-documented','Limited passive — exact proc range unverified'].includes(entry.category);
    return {
      ...fallback,
      ...entry,
      certificateInventoryType:entry.certificateInventoryType??fallback.certificateInventoryType,
      category:oldBuiltIn?fallback.category:entry.category,
      min:oldBuiltIn?fallback.min:(entry.min??fallback.min),
      typical:oldBuiltIn?fallback.typical:(entry.typical??fallback.typical),
      max:oldBuiltIn?fallback.max:(entry.max??fallback.max)
    };
  });
  const upgraded=out.map(entry=>{
    let next={...entry};
    if(
      schemaVersion<12 &&
      next.assumedLikelihoodClass==='MEDIUM' &&
      (next.category.startsWith('Wooden exclusive')||next.category.startsWith('Ripped exclusive'))
    ){
      next={...next,assumedLikelihoodClass:'LOW' as const};
    }
    if(schemaVersion<13){
      const fallback=defaultsByKey.get(key(next));
      const empiricalConfidence=next.observedSampleCount>=10?'Empirical':next.observedSampleCount>=4?'Medium':next.observedSampleCount>=1?'Low':'Unknown';
      // Older builds overwrote mechanic confidence with sample-size confidence.
      // Restore the built-in mechanic/range confidence where known.
      next={
        ...next,
        confidence:fallback?.confidence??next.confidence,
        empiricalConfidence
      };
    }else if(!next.empiricalConfidence){
      next={...next,empiricalConfidence:next.observedSampleCount>=10?'Empirical':next.observedSampleCount>=4?'Medium':next.observedSampleCount>=1?'Low':'Unknown'};
    }
    return next;
  });
  const existing=new Set(upgraded.map(key));
  if(schemaVersion<11){
    for(const entry of defaults) if(!existing.has(key(entry))) upgraded.push(entry);
  }
  return upgraded;
}

/** Schema 19: outcome names are canonical, one row per (tier, slot, effect) with alias rows
 * merged (observations kept), every current catalogue outcome has a row for its range, and
 * rows that are not current outcomes of their tier (plain Luck on Wooden/Ripped, Fossil
 * Finder, custom rows) stay readable but are marked legacy. Pool membership never comes
 * from these rows, so `enabled` cannot change outcome probabilities. */
/** Catalogue ranges added after rows were first stored (Golden Hour: owner-reported 20 Dec 2026). */
const LEARNED_RANGES=new Set(['Premium Certificate of Authenticity|Golden Hour']);
function canonicaliseAuthModel(rows: AppData['authModel'], defaults: AppData['authModel']): AppData['authModel'] {
  const key=(e:AppData['authModel'][number])=>`${e.certificateInventoryType??'legacy'}|${e.certificateType}|${e.slot}|${e.outcome}`;
  const merged=new Map<string,AppData['authModel'][number]>();
  for(const row of rows){
    const next={...row,outcome:canonicalEffect(row.outcome),observedValues:[...row.observedValues]};
    const existing=merged.get(key(next));
    if(existing){
      existing.observedValues.push(...next.observedValues);
      existing.observedSampleCount+=next.observedSampleCount;
    }else merged.set(key(next),next);
  }
  for(const row of defaults)if(!merged.has(key(row)))merged.set(key(row),{...row,observedValues:[]});
  const defaultByKey=new Map(defaults.map(row=>[key(row),row]));
  return [...merged.values()].map(stored=>{
    // Ranges learned after a device stored its rows fill those rows once they are still blank;
    // a range the owner entered is kept.
    const known=LEARNED_RANGES.has(stored.certificateInventoryType+'|'+stored.outcome)?defaultByKey.get(key(stored)):undefined;
    const row=known&&stored.min===undefined&&stored.max===undefined
      ?{...stored,min:known.min,typical:known.typical,max:known.max}:stored;
    const type=row.certificateInventoryType;
    const current=type&&(['Head','Back','Wrist'] as const).some(slot=>(row.slot==='Any'||row.slot===slot)&&currentPool(type,slot).includes(row.outcome));
    if(current||!row.enabled||!type)return row;
    return {...row,enabled:false,category:row.category.startsWith('Legacy')?row.category:'Legacy — not a current outcome of this certificate'};
  });
}

function canonicalRoll(roll: CertificateRollLog): CertificateRollLog {
  return {
    ...roll,
    previousAuthentication: typeof roll.previousAuthentication === 'string' ? canonicalEffect(roll.previousAuthentication) : roll.previousAuthentication,
    newAuthentication: typeof roll.newAuthentication === 'string' ? canonicalEffect(roll.newAuthentication) : roll.newAuthentication
  };
}

function conditionOrUndefined(value:unknown):number|undefined {
  if(value===undefined||value===null||value==='')return undefined;
  const n=Number(value);
  if(!Number.isFinite(n)||n<0||n>100)throw new Error('Item condition must be between 0 and 100%.');
  return n;
}

function normalizeOwnedCertificate(raw: AppData['ownedCertificates'][number]):AppData['ownedCertificates'][number]{
  const types=['Wooden Certificate of Authenticity','Ripped Certificate of Authenticity','Premium Certificate of Authenticity','Limited Certificate of Authenticity','Thanksgiving Certificate of Authenticity'];
  if(!types.includes(raw?.type))throw new Error('Unsupported certificate type.');
  const quantity=Number(raw?.quantity);
  if(!Number.isSafeInteger(quantity)||quantity<0)throw new Error('Certificate quantity must be a non-negative integer.');
  const gradeStars=raw.gradeStars===undefined?undefined:Number(raw.gradeStars);
  if(gradeStars!==undefined&&(!Number.isSafeInteger(gradeStars)||gradeStars<0||gradeStars>5))throw new Error('Certificate star grade must be an integer from 0 to 5.');
  return {id:raw.id||crypto.randomUUID(),type:raw.type,quantity,
    displayedValue:raw.displayedValue===undefined?undefined:finite(raw.displayedValue),
    conditionPct:conditionOrUndefined(raw.conditionPct),
    rarity:typeof raw.rarity==='string'?raw.rarity:undefined,
    gradeStars,
    mutation:typeof raw.mutation==='string'&&raw.mutation.trim()?raw.mutation.trim():undefined};
}

const ROLL_CERTIFICATE_TYPES = ['Normal Certificate of Authenticity','Premium Certificate of Authenticity','Limited Certificate of Authenticity','Certificate of Alienticity','Certificate of Clownticity'] as const;
const OWNED_CERTIFICATE_TYPES = ['Wooden Certificate of Authenticity','Ripped Certificate of Authenticity','Premium Certificate of Authenticity','Limited Certificate of Authenticity','Certificate of Clownticity','Thanksgiving Certificate of Authenticity'] as const;

/** Every roll-history row is rebuilt with typed fields, so restored numeric strings
 * become numbers and malformed rows are rejected before any screen renders them.
 */
export function normalizeRollLog(raw: unknown, index = 0): CertificateRollLog {
  const prefix = `Roll log row ${index + 1}`;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${prefix}: invalid entry.`);
  const r = raw as Record<string, unknown>;
  const text = (key: string, required = true): string => {
    const value = r[key];
    if (typeof value === 'string') return value;
    if (value === undefined || value === null) { if (required) throw new Error(`${prefix}: ${key} is required.`); return ''; }
    throw new Error(`${prefix}: ${key} must be text.`);
  };
  const number = (key: string): number => {
    const value = r[key];
    const n = typeof value === 'string' && value.trim() === '' ? NaN : Number(value);
    if ((typeof value !== 'number' && typeof value !== 'string') || !Number.isFinite(n)) throw new Error(`${prefix}: ${key} is not a finite number.`);
    return n;
  };
  const optionalNumber = (key: string): number | undefined => r[key] === undefined || r[key] === null ? undefined : number(key);
  const slot = text('slot');
  if (!['Head','Back','Wrist'].includes(slot)) throw new Error(`${prefix}: invalid slot.`);
  const inventoryType = r.certificateInventoryType === undefined || r.certificateInventoryType === null ? undefined : text('certificateInventoryType');
  if (inventoryType !== undefined && !OWNED_CERTIFICATE_TYPES.includes(inventoryType as never)) throw new Error(`${prefix}: unsupported certificate type.`);
  const certificateType = r.certificateType === undefined && inventoryType
    ? (inventoryType.startsWith('Premium') ? 'Premium Certificate of Authenticity' : inventoryType.startsWith('Limited') ? 'Limited Certificate of Authenticity' : 'Normal Certificate of Authenticity')
    : text('certificateType');
  if (!ROLL_CERTIFICATE_TYPES.includes(certificateType as never)) throw new Error(`${prefix}: unsupported certificate type.`);
  const gradeStars = optionalNumber('certificateGradeStars');
  if (gradeStars !== undefined && (!Number.isSafeInteger(gradeStars) || gradeStars < 0 || gradeStars > 5)) throw new Error(`${prefix}: certificate star grade must be an integer from 0 to 5.`);
  const date = text('date', false);
  if (r.modelWarnings !== undefined && (!Array.isArray(r.modelWarnings) || r.modelWarnings.some(w => typeof w !== 'string'))) throw new Error(`${prefix}: model warnings must be text.`);
  const position = optionalNumber('normalizedRollPosition');
  return {
    id: text('id', false) || crypto.randomUUID(),
    date: date || new Date(0).toISOString(),
    certificateType: certificateType as CertificateRollLog['certificateType'],
    itemId: text('itemId', false),
    itemName: text('itemName', false),
    slot: slot as CertificateRollLog['slot'],
    previousAuthentication: text('previousAuthentication', false),
    previousValue: number('previousValue'),
    newAuthentication: text('newAuthentication'),
    newValue: number('newValue'),
    improvedBestSet: Boolean(r.improvedBestSet),
    bestScoreBefore: number('bestScoreBefore'),
    bestScoreAfter: number('bestScoreAfter'),
    ...(r.certificateId === undefined || r.certificateId === null ? {} : { certificateId: text('certificateId') }),
    ...(gradeStars === undefined ? {} : { certificateGradeStars: gradeStars }),
    ...(typeof r.certificateMutation === 'string' && r.certificateMutation.trim() ? { certificateMutation: r.certificateMutation.trim() } : {}),
    ...(inventoryType ? { certificateInventoryType: inventoryType as CertificateRollLog['certificateInventoryType'] } : {}),
    ...(position === undefined ? {} : { normalizedRollPosition: position }),
    ...(r.observedStatDeltas === undefined || r.observedStatDeltas === null ? {} : { observedStatDeltas: validateStatDeltas(r.observedStatDeltas, `${prefix}: observed stat deltas`) }),
    ...(Array.isArray(r.modelWarnings) ? { modelWarnings: [...r.modelWarnings as string[]] } : {})
  };
}

/** Startup never refuses or drops saved history: a row this build cannot type strictly
 * keeps every stored field; only fields that would break rendering are coerced. An
 * unrecognised certificate type or slot is kept verbatim, so it matches no model.
 */
function coerceStoredRollLog(raw: unknown, index: number): CertificateRollLog {
  try { return normalizeRollLog(raw, index); } catch { /* lenient fallback below */ }
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const str = (value: unknown) => typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value);
  const out: Record<string, unknown> = {
    ...r,
    id: str(r.id) || crypto.randomUUID(), date: str(r.date) || new Date(0).toISOString(),
    certificateType: str(r.certificateType), itemId: str(r.itemId), itemName: str(r.itemName), slot: str(r.slot),
    previousAuthentication: str(r.previousAuthentication), previousValue: finite(r.previousValue),
    newAuthentication: str(r.newAuthentication), newValue: finite(r.newValue), improvedBestSet: Boolean(r.improvedBestSet),
    bestScoreBefore: finite(r.bestScoreBefore), bestScoreAfter: finite(r.bestScoreAfter)
  };
  const grade = Number(r.certificateGradeStars);
  if (r.certificateGradeStars !== undefined && !(r.certificateGradeStars !== null && Number.isSafeInteger(grade) && grade >= 0 && grade <= 5)) delete out.certificateGradeStars;
  else if (r.certificateGradeStars !== undefined) out.certificateGradeStars = grade;
  if (r.normalizedRollPosition !== undefined && !Number.isFinite(Number(r.normalizedRollPosition))) delete out.normalizedRollPosition;
  else if (r.normalizedRollPosition !== undefined) out.normalizedRollPosition = Number(r.normalizedRollPosition);
  if (r.observedStatDeltas !== undefined) { try { validateStatDeltas(r.observedStatDeltas, 'stored deltas'); } catch { delete out.observedStatDeltas; } }
  if (r.modelWarnings !== undefined) {
    if (Array.isArray(r.modelWarnings)) out.modelWarnings = r.modelWarnings.filter((w): w is string => typeof w === 'string');
    else delete out.modelWarnings;
  }
  return out as unknown as CertificateRollLog;
}

function normalizeSettings(raw: Partial<AppData['settings']> | undefined,current=false): AppData['settings'] {
  // The app has one fixed optimisation policy and no settings editor. Apply it to
  // every load and restore, including same-version backups with hidden overrides.
  const clamp=(v:unknown,fallback:number,max:number)=>typeof v==='number'&&Number.isFinite(v)?Math.min(max,Math.max(0,v)):fallback;
  const minimumPolicy=raw?.arrowPolicy==='minimum';
  // The Arrow minimum is whatever the slider last set (0-500); data from before the minimum policy starts at the default.
  const target=current&&minimumPolicy?clamp(raw?.arrowTargetMin,ARROW_MINIMUM,500):ARROW_MINIMUM;
  return {...LOCKED_DEFAULT_SETTINGS,arrowTargetMin:target,arrowTargetMax:target,
    goalMode:minimumPolicy&&raw?.goalMode==='luck'?'luck':'arrow',...(typeof raw?.luckTarget==='number'&&Number.isFinite(raw.luckTarget)?{luckTarget:raw.luckTarget}:{}),
    droughtbreakerStacks:0,goldenHourLuck:100,intermissionLuck:0};
}

function normalizeItem(i: GearItem): GearItem {
  const now = new Date().toISOString();
  const baseName = typeof i?.baseName === 'string' && i.baseName.trim()
    ? i.baseName.trim()
    : inferBaseName(typeof i?.name === 'string' ? i.name : '');
  const stats = {
    luck: finite(i?.stats?.luck), energy: finite(i?.stats?.energy), tip: finite(i?.stats?.tip), walk: finite(i?.stats?.walk),
    vehicle: finite(i?.stats?.vehicle), recovery: finite(i?.stats?.recovery), zone: finite(i?.stats?.zone),
    arrowReduction: finite(i?.stats?.arrowReduction), npc: finite(i?.stats?.npc)
  };
  const authenticated = Boolean(i?.authenticated);
  const rawAuthentication = i?.authentication ?? { kind: 'None' as const, effect: '', value: 0 };
  // Older spellings (Droughtbreaker, Club Packed, Timekeeper...) load as the canonical effect.
  const authentication = typeof rawAuthentication.effect === 'string' ? { ...rawAuthentication, effect: canonicalEffect(rawAuthentication.effect) } : rawAuthentication;
  return {
    id: i?.id || crypto.randomUUID(),
    displayedValue: i?.displayedValue,
    baseName,
    name: generateGearName(baseName, stats, authenticated, authentication),
    slot: i?.slot,
    ...(typeof i?.sourceImage === 'string' ? {sourceImage:i.sourceImage} : {}),
    ...(typeof i?.needsReview === 'boolean' ? {needsReview:i.needsReview} : {}),
    ...(Array.isArray(i?.metadataUncertain) ? {metadataUncertain:i.metadataUncertain.filter((field):field is string => typeof field === 'string')} : {}),
    ...(typeof i?.reviewNotes === 'string' ? {reviewNotes:i.reviewNotes} : {}),
    ...(typeof i?.rarity === 'string' ? {rarity:i.rarity} : {}),
    ...(typeof i?.gradeStarColour === 'string' ? {gradeStarColour:i.gradeStarColour} : {}),
    ...(typeof i?.foundBy === 'string' ? {foundBy:i.foundBy} : {}),
    ...(typeof i?.foundDate === 'string' ? {foundDate:i.foundDate} : {}),
    ...(ITEM_LOCATIONS.includes(i?.location as ItemLocation) ? {location:i.location} : {}),
    mutation: typeof i?.mutation === 'string' ? i.mutation : undefined,
    conditionPct: i?.conditionPct === undefined || i?.conditionPct === null
      ? undefined : finite(i.conditionPct),
    ...gradeOf(i?.gradeStars),
    favourite: Boolean(i?.favourite),
    authenticated,
    authentication,
    stats,
    createdAt: i?.createdAt || now,
    updatedAt: i?.updatedAt || now
  };
}

function validGradeObservation(o: unknown): o is AppData['gradeObservations'][number] {
  const v = o as AppData['gradeObservations'][number];
  return Boolean(v) && typeof v.id === 'string' && typeof v.itemName === 'string'
    && [v.fromStars, v.toStars].every(n => Number.isInteger(n) && n >= 0 && n <= 5) && Number.isFinite(v.ratio) && v.ratio > 0;
}

/** A recorded star grade (whole number 0-5); anything else is left unrecorded. */
function gradeOf(value: unknown): { gradeStars?: number } {
  const n = Number(value);
  return value !== undefined && value !== null && Number.isInteger(n) && n >= 0 && n <= 5 ? { gradeStars: n } : {};
}
function finite(v: unknown) { const n = Number(v); return Number.isFinite(n) ? n : 0; }
function errorMessage(error: unknown) { return error instanceof Error ? error.message : String(error ?? 'unknown error'); }

export function exportJson(data: AppData): string { return JSON.stringify(data, null, 2); }
export function importJson(text: string): AppData {
  const parsed = JSON.parse(text) as AppData;
  validateImportedData(parsed);
  return normalizeData(parsed, { preserveInventory: true });
}

function validateImportedData(raw: AppData): void {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.gear)) throw new Error('Invalid backup: gear array is missing.');
  const ids = new Set<string>();
  raw.gear.forEach((item, index) => {
    const prefix = `Gear row ${index + 1}`;
    if (!item || typeof item !== 'object') throw new Error(`${prefix}: invalid item.`);
    const sourceName = typeof item.baseName === 'string' && item.baseName.trim() ? item.baseName : item.name;
    if (typeof sourceName !== 'string' || !sourceName.trim()) throw new Error(`${prefix}: item name is required.`);
    if (!['Head','Back','Wrist'].includes(item.slot)) throw new Error(`${prefix}: invalid slot.`);
    if (item.mutation !== undefined && typeof item.mutation !== 'string') throw new Error(`${prefix}: invalid mutation label.`);
    if (item.conditionPct !== undefined && (typeof item.conditionPct !== 'number' || !Number.isFinite(item.conditionPct) || item.conditionPct < 0 || item.conditionPct > 100))
      throw new Error(`${prefix}: condition must be between 0 and 100%.`);
    if (item.id) {
      if (ids.has(item.id)) throw new Error(`${prefix}: duplicate item ID ${item.id}.`);
      ids.add(item.id);
    }
    for (const [key,value] of Object.entries(item.stats ?? {})) {
      if (value !== '' && value !== null && value !== undefined && !Number.isFinite(Number(value))) throw new Error(`${prefix}: ${key} is not a finite number.`);
    }
    if (item.authentication?.statDeltas !== undefined) validateStatDeltas(item.authentication.statDeltas, `${prefix}: Authentication Stat Deltas`);
    if (item.authentication?.kind !== undefined && !['None','Normal','Premium','Limited','Alien','Carnival'].includes(item.authentication.kind)) throw new Error(`${prefix}: invalid authentication type.`);
    if (item.authentication?.value !== undefined && !Number.isFinite(Number(item.authentication.value))) throw new Error(`${prefix}: authentication value is not finite.`);
  });
  if (raw.settings && typeof raw.settings === 'object') {
    for (const [key,value] of Object.entries(raw.settings)) {
      if (key === 'version') continue;
      if (key === 'arrowPolicy') { if(value!=='minimum')throw new Error('Settings: invalid Arrow policy.'); continue; }
      if (key === 'goalMode') { if(value!=='arrow'&&value!=='luck')throw new Error('Settings: invalid goal mode.'); continue; }
      if (!Number.isFinite(Number(value))) throw new Error(`Settings: ${key} is not a finite number.`);
    }
  }
  if (raw.theme !== undefined && !['system','light','dark'].includes(raw.theme)) throw new Error('Invalid backup: theme is not supported.');
  if (raw.authModel !== undefined && !Array.isArray(raw.authModel)) throw new Error('Invalid backup: authentication model must be an array.');
  for (const [index,entry] of (raw.authModel ?? []).entries()) {
    if (!entry || typeof entry !== 'object' || typeof entry.outcome !== 'string' || !entry.outcome.trim()) throw new Error(`Authentication model row ${index + 1}: outcome is required.`);
    for (const [label,value] of [['min',entry.min],['typical',entry.typical],['max',entry.max]] as const) if (value !== undefined && !Number.isFinite(Number(value))) throw new Error(`Authentication model row ${index + 1}: ${label} is not finite.`);
    if (!Array.isArray(entry.observedValues) || entry.observedValues.some(v=>!Number.isFinite(Number(v)))) throw new Error(`Authentication model row ${index + 1}: observed values must be finite numbers.`);
  }
  if (raw.rollLog !== undefined && !Array.isArray(raw.rollLog)) throw new Error('Invalid backup: certificate roll log must be an array.');
  // Rows are fully validated and typed by normalizeRollLog during normalisation.
  for (const [index,roll] of (raw.rollLog ?? []).entries()) normalizeRollLog(roll, index);
  if (raw.trophies !== undefined && !Array.isArray(raw.trophies)) throw new Error('Gavel trophies must be an array.');
  for (const [index,item] of (raw.trophies ?? []).entries()) {
    if (!Array.isArray(item.modifiers) || item.modifiers.length > 3) throw new Error(`Gavel Trophy row ${index + 1}: modifiers must contain at most three entries.`);
    for (const modifier of item.modifiers) {
      if (!modifier?.mutation?.trim()) throw new Error(`Gavel Trophy row ${index + 1}: mutation is required.`);
      if (!Number.isFinite(Number(modifier.boostPct)) || Number(modifier.boostPct) < 0) throw new Error(`Gavel Trophy row ${index + 1}: boost must be a non-negative finite number.`);
    }
  }
  if (raw.trophySettings !== undefined) {
    if (raw.trophySettings.maxActive !== undefined && !Number.isFinite(Number(raw.trophySettings.maxActive))) throw new Error('Trophy settings: legacy maxActive must be finite when present.');
    if (!Array.isArray(raw.trophySettings.mutationWeights)) throw new Error('Trophy settings: mutation weights must be an array.');
    for (const weight of raw.trophySettings.mutationWeights) if (!weight?.mutation?.trim() || !Number.isFinite(Number(weight.multiplier)) || Number(weight.multiplier) < 0) throw new Error('Trophy settings: every mutation needs a non-negative finite multiplier.');
  }
}

