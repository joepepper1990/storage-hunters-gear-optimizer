/**
 * Evidence for the research studies, from everything the companion saw: every Item History
 * action (non-wearables too, so mutation frequencies are not biased towards what is kept), items
 * read in full on screen, and authentication results paired with the certificate Item History
 * says was used. Records hold game data only: no player names (sale buyers are NPC types).
 */
import { plausibleRoll, type AuthResult } from './authResults';
import { certificateType } from './historyChanges';
import type { HistoryEntry, HistoryLog } from './itemHistory';
import type { AuctionWon, HudContext, LuckPanel, ScreenItem } from './screenReads';
import type { SeenItem } from './gridReads';

export interface ResearchRecord { key: string; kind: 'history' | 'item' | 'auth' | 'auction' | 'context'; observedAt: string; data: Record<string, unknown> }

const iso = (utcMinute: string) => utcMinute.length === 17 ? utcMinute.replace('Z', ':00Z') : utcMinute;
const minutes = (utcMinute: string) => Date.parse(iso(utcMinute)) / 60000;
const ARRIVAL = /Unloaded to inventory|Picked up/i;

function historyData(e: HistoryEntry): Record<string, unknown> {
  const { key: _key, agoSeconds: _ago, ...rest } = e;
  return { ...rest, arrival: ARRIVAL.test(e.detail) };
}

export function researchRecords(log: HistoryLog, items: Array<(ScreenItem | AuthResult | AuctionWon | HudContext | LuckPanel | SeenItem | { source: 'totals' }) & { seenAt: string }>): ResearchRecord[] {
  const out: ResearchRecord[] = [];
  const entries = Object.values(log.entries);
  for (const { entry, count } of entries)
    for (let n = 0; n < count; n++) out.push({ key: `h|${entry.key}#${n}`, kind: 'history', observedAt: iso(entry.utcMinute), data: historyData(entry) });
  const uses = entries.map(x => x.entry).filter(e => e.action === 'Used' && certificateType(e.name) && /Used to authenticate/i.test(e.detail));
  for (const item of items) {
    // The worn totals and where items are kept are inventory state, not research evidence.
    if (item.source === 'totals' || item.source === 'grid' || item.source === 'placed') continue;
    // What the main screen showed: the Luck total, game clock and any event, for Luck and mutation studies.
    if (item.source === 'hud') {
      const { luck, clock, event } = item;
      out.push({ key: `c|${item.key}`, kind: 'context', observedAt: iso(item.seenAt), data: { ...(luck !== undefined ? { luck } : {}), ...(clock ? { clock } : {}), ...(event ? { event } : {}) } });
      continue;
    }
    // The Luck panel: the overall Luck and what each source adds.
    if (item.source === 'luck-panel') {
      out.push({ key: `c|${item.key}`, kind: 'context', observedAt: iso(item.seenAt), data: { ...(item.overall !== undefined ? { luck: item.overall } : {}), sources: item.sources } });
      continue;
    }
    if (item.source === 'auction-won') { out.push({ key: `w|${item.key}`, kind: 'auction', observedAt: iso(item.seenAt), data: { lot: item.lot, bid: item.bid } }); continue; }
    if (item.source === 'auth-result') {
      const near = uses.filter(u => Math.abs(minutes(u.utcMinute) - minutes(item.seenAt)) <= 2);
      const use = near.length === 1 ? near[0] : undefined;
      const type = use ? certificateType(use.name) : undefined;
      if (type && !plausibleRoll(type, item.effect, item.value)) continue; // a misread, not evidence
      out.push({ key: `a|${item.key}`, kind: 'auth', observedAt: iso(item.seenAt), data: { effect: item.effect, value: item.value,
        ...(type ? { certificate: type, certificateStars: use!.stars, item: /Used to authenticate (.+)$/i.exec(use!.detail)?.[1]?.trim() } : {}) } });
    } else {
      const { key, seenAt, ...rest } = item as ScreenItem & { seenAt: string; key?: string };
      if (!key) continue;
      out.push({ key: `i|${key}`, kind: 'item', observedAt: iso(seenAt), data: rest as Record<string, unknown> });
    }
  }
  return out;
}
