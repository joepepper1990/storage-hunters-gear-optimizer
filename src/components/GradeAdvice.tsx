import { useMemo } from 'react';
import type { GearLoadoutCollection } from '../engine/gearLoadouts';
import { regradeSuggestions, type RegradeSuggestion } from '../engine/regrade';
import { approvedPerStar } from '../engine/approvals';
import type { AppData } from '../types';
import { itemTitle } from '../ui';

const LINE: Record<RegradeSuggestion['advice'], (s: RegradeSuggestion) => string> = {
  grade: () => 'ungraded: a grade can only raise its stats',
  regrade: () => '1★: a regrade can only keep or raise it',
  gamble: () => '2★: a regrade is an even chance of 1★ or 3★'
};

/**
 * What to grade next, from the items in the best sets (the grading engine's own order:
 * ungraded first, then 1★, then 2★; Main Auction pieces before specialist ones). Cleaning is
 * mentioned only for what it is known to do.
 */
export function GradeAdvice({ data, loadouts }: { data: AppData; loadouts: GearLoadoutCollection }) {
  const advice = useMemo(() => {
    const all = regradeSuggestions(loadouts, data.settings, data.gradeObservations ?? [], approvedPerStar(data));
    const main = new Set(loadouts.main ? [loadouts.main.head.id, loadouts.main.back.id, loadouts.main.wrist.id] : []);
    return { ...all, unrecorded: all.unrecorded.filter(i => main.has(i.id)) };
  }, [loadouts, data.settings, data.gradeObservations, data.approvedFindings]);
  // Home shows one Best Set, so grading advice is about the pieces in it.
  const top = advice.suggestions.filter(s => s.sets.includes('Auction')).slice(0, 3);
  if (!top.length && !advice.unrecorded.length) return null;
  const pct = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v * 1000) / 10}%`;
  return <article className="answerCard gradeAdvice" aria-label="What to grade">
    <div className="sectionTitle"><strong>What to grade</strong><span className="chip">{advice.starValue ? `1★ ≈ ${pct(advice.starValue.perStar)} (${advice.starValue.count} seen)` : 'star value not yet learned'}</span></div>
    <ul className="plainList">
      {top.map(s => <li key={s.item.id}><strong>{s.advice === 'gamble' ? 'Maybe grade' : 'Grade'}: {itemTitle(s.item)}</strong>
        <small> · {LINE[s.advice](s)}{s.expectedChange !== undefined ? ` (about ${pct(s.expectedChange)} on average)` : ''}</small></li>)}
    </ul>
    {advice.unrecorded.length > 0 && <p className="muted">{advice.unrecorded.length === 1 ? '1 item' : `${advice.unrecorded.length} items`} in your Best Set {advice.unrecorded.length === 1 ? 'has' : 'have'} no star grade recorded ({advice.unrecorded.slice(0, 3).map(itemTitle).join(', ')}): set it on Equipment so this advice includes {advice.unrecorded.length === 1 ? 'it' : 'them'}.</p>}
    <p className="muted">Cleaning: washing raises condition, and condition is only known to change an item's sale value, not its stats. Wash what you are about to sell, not what you wear.</p>
  </article>;
}
