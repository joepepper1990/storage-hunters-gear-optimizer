import './companion-host';
import { parsePanel, type PanelRead, type PanelScan } from './scanner/panel';
import { applyDraft, knownSlots, matchDraft } from './data/screenshotImport';
import { importJson } from './data/storage';
import { fingerprint } from './data/sync';
import { makeEmptyData } from './defaults';
import { CERTIFICATE_CATALOGUE } from './authentication';
import { mergeReading, readItemHistory, type HistoryLog, type OcrLine } from './companion/itemHistory';
import { addToInbox, proposeAuthentications, proposeChanges, proposeScreenItems, screenItemKey } from './companion/historyChanges';
import { autoApply, tidyInbox } from './companion/autoApply';
import { researchRecords } from './companion/research';
import { readAuthResult, type AuthResult } from './companion/authResults';
import { readGrid, readPlacedGavels, type SeenItem } from './companion/gridReads';
import { proposeSeen, seenIdentity, wornPieces } from './companion/seenChanges';
import { readDetailPanel, readItemLabels, readTooltips, readTotalBonuses, readAuctionWon, readHud, readLuckPanel, type AuctionWon, type LuckPanel, type ColouredLine, type HudContext, type ScreenItem, type WornTotals } from './companion/screenReads';
import { readSaleToasts } from './companion/liveEvents';
import type { AppData } from './types';

/**
 * The website's own item logic, packaged for the Windows companion. The companion runs this
 * bundle in a sandboxed JavaScript engine, so reading, matching and applying an item is done
 * by exactly the code the website uses. Everything crosses the boundary as JSON text: no
 * functions, dates or class instances.
 */
const data = (json: string): AppData => importJson(json);

export const SHCore = {
  /** The data schema this bundle reads and writes. The companion must not write data that is newer. */
  schemaVersion: makeEmptyData().schemaVersion as number,
  /** Checks and normalises stored data exactly like restoring a backup. */
  normalise: (dataJson: string): string => JSON.stringify(data(dataJson)),
  /** Turns text read from an item panel into a validated draft. Known item names give the slot. */
  parsePanel: (readJson: string, dataJson?: string): string =>
    JSON.stringify(parsePanel(JSON.parse(readJson) as PanelRead, dataJson ? knownSlots(data(dataJson)) : new Map())),
  /** How a draft relates to the inventory: update, another copy, new, or invalid. */
  matchDraft: (dataJson: string, draftJson: string): string =>
    JSON.stringify(matchDraft(data(dataJson), JSON.parse(draftJson) as PanelScan)),
  /** The inventory with the draft applied. `now` and `id` are supplied so the result is repeatable. */
  applyDraft: (dataJson: string, draftJson: string, now: string, id: string): string =>
    JSON.stringify(applyDraft(data(dataJson), JSON.parse(draftJson) as PanelScan, now, id)),
  fingerprint: (dataJson: string): string => fingerprint(data(dataJson)),
  certificateCatalogue: (): string => JSON.stringify(CERTIFICATE_CATALOGUE),
  /** OCR lines of one Item History screen → page info and entries (see src/companion/itemHistory.ts). */
  readItemHistory: (linesJson: string): string => JSON.stringify(readItemHistory(JSON.parse(linesJson) as OcrLine[])),
  /** OCR lines of the bottom-right toast region → a reading of named sales seen while playing. */
  readSaleToasts: (linesJson: string, utcMinute: string): string =>
    JSON.stringify({ entries: readSaleToasts(JSON.parse(linesJson) as OcrLine[], utcMinute), partialRows: 0 }),
  /** Adds a reading (from readItemHistory) to a history log; returns {log, added, review}. */
  mergeHistory: (logJson: string, readingJson: string): string => {
    const log = JSON.parse(logJson) as HistoryLog;
    const result = mergeReading(log, JSON.parse(readingJson));
    return JSON.stringify({ log, ...result });
  },
  /** OCR lines (with Color) of one frame → wearables on item labels (auction pickups, placed items), each with its key. */
  readItemLabels: (linesJson: string, dataJson?: string): string => {
    // Without the inventory (the companion reads labels before it has fetched it) names are kept as read;
    // proposeAll fills in the slot and the known name from the real inventory.
    const d = dataJson ? data(dataJson) : undefined;
    return JSON.stringify(readItemLabels(JSON.parse(linesJson) as ColouredLine[], d ? knownSlots(d) : new Map(), d ? d.gear.map(g => g.baseName) : [])
      .map(i => ({ ...i, key: screenItemKey(i) })));
  },
  /** OCR lines of one frame → the authentication result shown ("-17% Bid Arrow Speed"), or null. */
  readAuthResult: (linesJson: string, utcMinute: string): string => JSON.stringify(readAuthResult(JSON.parse(linesJson) as OcrLine[], utcMinute) ?? null),
  /** OCR lines (with Color) of one frame → accessory hover tooltips, each with its key (used to notice stats changed by grading). */
  readTooltips: (linesJson: string): string =>
    JSON.stringify(readTooltips(JSON.parse(linesJson) as ColouredLine[], new Map()).map(i => ({ ...i, key: screenItemKey(i) }))),
  /** OCR lines of one frame → the AUCTION WON screen's lot and winning bid, or null. */
  readAuctionWon: (linesJson: string, utcMinute: string): string => JSON.stringify(readAuctionWon(JSON.parse(linesJson) as OcrLine[], utcMinute) ?? null),
  /** OCR lines of one frame → the Luck total, game clock and event banner on the main screen, or null. */
  readHud: (linesJson: string, utcMinute: string, height?: string | number): string =>
    JSON.stringify(readHud(JSON.parse(linesJson) as OcrLine[], utcMinute, height === undefined ? 1080 : Number(height)) ?? null),
  /** OCR lines of one frame → the Luck panel's overall Luck and its sources (Collection Book, Net Worth…), or null. */
  readLuckPanel: (linesJson: string, utcMinute: string): string => JSON.stringify(readLuckPanel(JSON.parse(linesJson) as OcrLine[], utcMinute) ?? null),
  /**
   * OCR lines of one frame → cells of a Storage Crate or My Inventory grid (where items are kept), each
   * with its key and identity (the same item wherever it is seen). Names are matched to the inventory later, in proposeAll.
   */
  readGrid: (linesJson: string, height?: string | number): string =>
    JSON.stringify(readGrid(JSON.parse(linesJson) as OcrLine[], [], height === undefined ? 1080 : Number(height)).map(i => ({ ...i, identity: seenIdentity(i) }))),
  /** OCR lines of one frame → Gavels placed on the plot, from their hover tooltips (boosts and charm). */
  readPlacedGavels: (linesJson: string): string => JSON.stringify(readPlacedGavels(JSON.parse(linesJson) as OcrLine[]).map(i => ({ ...i, identity: seenIdentity(i) }))),
  /** OCR lines of one frame → the worn set's TOTAL BONUSES (Luck and Arrow), or null. */
  readTotalBonuses: (linesJson: string): string => JSON.stringify(readTotalBonuses(JSON.parse(linesJson) as OcrLine[]) ?? null),
  /** OCR lines of one frame plus the star count measured in its panel → a Gavel in an inventory detail panel, or null. */
  readDetailPanel: (linesJson: string, stars: string | number): string => {
    const item = readDetailPanel(JSON.parse(linesJson) as OcrLine[], Number(stars));
    return JSON.stringify(item ? { ...item, key: screenItemKey(item) } : null);
  },
  /** Everything the companion has seen → the inventory with new review items (history, sale toasts, item labels and panels). */
  proposeAll: (dataJson: string, logJson: string, itemsJson: string, now?: string): string => {
    const d = data(dataJson), log = JSON.parse(logJson) as HistoryLog;
    const all = JSON.parse(itemsJson) as Array<(ScreenItem | AuthResult | WornTotals | AuctionWon | SeenItem) & { seenAt: string }>;
    const items = all.filter((i): i is ScreenItem & { seenAt: string } => i.source === 'label' || i.source === 'panel' || i.source === 'tooltip');
    const worn = all.filter((i): i is WornTotals & { seenAt: string } => i.source === 'totals').sort((a, b) => a.seenAt.localeCompare(b.seenAt)).at(-1);
    const results = all.filter((i): i is AuthResult & { seenAt: string } => i.source === 'auth-result');
    const resolved = new Set(d.companionInbox?.resolved ?? []);
    const entries = Object.values(log.entries);
    const withTotals = worn && (!d.companionInbox?.worn || d.companionInbox.worn.seenAt < worn.seenAt)
      ? { ...d, companionInbox: { proposals: [], resolved: [], ...d.companionInbox, worn: { luck: worn.luck, arrowReduction: worn.arrowReduction, seenAt: worn.seenAt } } } : d;
    // A grid name Item History has also shown is a real item name, not a misread (see proposeSeen).
    const historyNames = new Set(entries.map(e => e.entry.name.toLowerCase()));
    const seen = all.filter((i): i is SeenItem & { seenAt: string } => i.source === 'grid' || i.source === 'placed')
      .map(i => i.source === 'grid' && historyNames.has(i.name.toLowerCase()) ? { ...i, nameInHistory: true } : i);
    // The piece worn in each slot, from the Accessories tab's EQUIPPED badge.
    const pieces = wornPieces(d, seen);
    const withWorn = JSON.stringify(pieces) !== JSON.stringify(d.companionInbox?.wornPieces ?? {})
      ? { ...withTotals, companionInbox: { proposals: [], resolved: [], ...withTotals.companionInbox, wornPieces: pieces } } : withTotals;
    const inbox = addToInbox(withWorn, [...proposeChanges(d, entries, resolved), ...proposeAuthentications(d, entries, results, resolved), ...proposeScreenItems(d, items),
      ...proposeSeen(d, seen, resolved)]);
    // Sure changes are made now (each with an Undo on the phone); the rest wait for the owner.
    return JSON.stringify(autoApply(tidyInbox(inbox), now ?? new Date().toISOString(), entries));
  },
  /** Research evidence from the log and items seen (see src/companion/research.ts), each with a stable key. */
  researchRecords: (logJson: string, itemsJson: string): string =>
    JSON.stringify(researchRecords(JSON.parse(logJson) as HistoryLog, JSON.parse(itemsJson) as Array<(ScreenItem | AuthResult | WornTotals | AuctionWon | HudContext | LuckPanel | SeenItem) & { seenAt: string }>)),
  /** The inventory with proposals for the log's entries added to its review inbox (nothing applied). */
  proposeFromHistory: (dataJson: string, logJson: string): string => {
    const d = data(dataJson), log = JSON.parse(logJson) as HistoryLog;
    return JSON.stringify(addToInbox(d, proposeChanges(d, Object.values(log.entries), new Set(d.companionInbox?.resolved ?? []))));
  }
};

(globalThis as { SHCore?: typeof SHCore }).SHCore = SHCore;
