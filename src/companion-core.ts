import './companion-host';
import { parsePanel, type PanelRead, type PanelScan } from './scanner/panel';
import { applyDraft, knownSlots, matchDraft } from './data/screenshotImport';
import { importJson } from './data/storage';
import { fingerprint } from './data/sync';
import { makeEmptyData } from './defaults';
import { CERTIFICATE_CATALOGUE } from './authentication';
import { readItemHistory, type OcrLine } from './companion/itemHistory';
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
  readItemHistory: (linesJson: string): string => JSON.stringify(readItemHistory(JSON.parse(linesJson) as OcrLine[]))
};

(globalThis as { SHCore?: typeof SHCore }).SHCore = SHCore;
