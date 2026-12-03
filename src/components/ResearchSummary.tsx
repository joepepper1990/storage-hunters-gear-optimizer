import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { luckMutationFindings, type LuckMutationRow } from '../engine/findings';

interface Counts { kind: string; observations: number; first_at: string; last_at: string }
interface Mutation { mutation: string; seen: number; on_arrival: number }
interface LuckReading { observed_at: string; data: { luck?: number; sources?: Record<string, number> } }
interface Auth { certificate: string | null; effect: string; rolls: number; average: number; lowest: number; highest: number }

const KIND: Record<string, string> = { history: 'item actions', item: 'items read in full', auth: 'authentication results', auction: 'auctions won', context: 'Luck and event readings' };

/**
 * What the Ally has recorded for the research studies, as plain counts. These are observations,
 * not findings: nothing here changes the optimiser.
 */
export function ResearchSummary({ client }: { client: SupabaseClient }) {
  const [state, setState] = useState<{ counts: Counts[]; mutations: Mutation[]; auth: Auth[]; luck?: LuckReading; luckRows: LuckMutationRow[] } | 'loading' | 'error'>('loading');
  useEffect(() => {
    let live = true;
    Promise.all([
      client.from('sh_research_counts').select('*'),
      client.from('sh_research_mutations').select('*').order('on_arrival', { ascending: false }).limit(12),
      client.from('sh_research_auth').select('*').order('rolls', { ascending: false }).limit(12),
      // The latest Luck panel reading (a context record with its sources).
      client.from('sh_research_observations').select('observed_at,data').eq('kind', 'context').not('data->sources', 'is', null).order('observed_at', { ascending: false }).limit(1),
      client.from('sh_research_luck_mutations').select('*')
    ]).then(([c, m, a, l, lm]) => {
      if (!live) return;
      if (c.error || m.error || a.error) { setState('error'); return; }
      const luck = !l.error ? (l.data as LuckReading[] | null)?.[0] : undefined;
      setState({ counts: c.data as Counts[], mutations: m.data as Mutation[], auth: a.data as Auth[], ...(luck ? { luck } : {}), luckRows: !lm.error ? (lm.data as LuckMutationRow[] | null) ?? [] : [] });
    }, () => live && setState('error'));
    return () => { live = false; };
  }, [client]);
  if (state === 'loading') return <p className="muted">Loading research…</p>;
  if (state === 'error') return <p className="muted">Research is not available right now.</p>;
  if (!state.counts.length) return <p className="muted">Nothing recorded yet. The Ally records every pickup, sale and authentication result it sees.</p>;
  const arrivals = state.mutations.reduce((n, m) => n + m.on_arrival, 0);
  return <div className="researchSummary">
    <p>{state.counts.map(c => `${c.observations.toLocaleString('en-GB')} ${KIND[c.kind] ?? c.kind}`).join(' · ')}</p>
    {state.luck?.data.sources && Object.keys(state.luck.data.sources).length > 0 && <><h3>Where your Luck comes from</h3>
      <ul className="plainList">{Object.entries(state.luck.data.sources).map(([name, pct]) => <li key={name}>{name}: +{pct}%</li>)}</ul>
      <p className="muted">{state.luck.data.luck !== undefined ? `Overall ${state.luck.data.luck.toLocaleString('en-GB')}%. ` : ''}From the Luck panel, {new Date(state.luck.observed_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.</p></>}
    {state.luckRows.length > 0 && <><h3>Mutation rate on pickups by Luck and event</h3>
      <ul className="plainList">{luckMutationFindings(state.luckRows).map(f => <li key={f.id}>
        <strong>{f.question.replace(/: how often is a pickup mutated\?$/, '')}</strong> <span className={`chip level-${f.level.toLowerCase().replace(/\s+/g, '-')}`}>{f.level}</span>
        <p>{f.answer}</p></li>)}</ul></>}
    {arrivals > 0 && <><h3>Mutations on items you picked up</h3>
      <ul className="plainList">{state.mutations.filter(m => m.on_arrival > 0).map(m => <li key={m.mutation}>{m.mutation}: {m.on_arrival} <small className="muted">({Math.round(m.on_arrival / arrivals * 1000) / 10}% of tags)</small></li>)}</ul></>}
    {state.auth.length > 0 && <><h3>Authentication results</h3>
      <ul className="plainList">{state.auth.map(a => <li key={`${a.certificate}|${a.effect}`}>{a.effect}{a.certificate ? ` (${a.certificate.replace(' Certificate of Authenticity', '')})` : ''}: {a.rolls} seen, {a.lowest}% to {a.highest}%, average {a.average}%</li>)}</ul></>}
    <p className="muted">Counts of what was seen, not proven rules: the optimiser keeps its current rules until a finding is confirmed.</p>
  </div>;
}
