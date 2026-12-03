import { useMemo } from 'react';
import type { AppData, GavelTrophy } from '../types';
import { optimiseTrophies, placedCharmLuck, effectiveTrophyModifiers, charmLabel, gavelMoveOpportunity } from '../engine/trophies';
import { num } from '../ui';
export function BestGavels({data,onEdit}:{data:AppData;onEdit?:(t:GavelTrophy)=>void}){
 const best=useMemo(()=>optimiseTrophies(data.trophies,data.trophySettings)[0],[data.trophies,data.trophySettings]);
 const move=useMemo(()=>gavelMoveOpportunity(data.trophies,data.trophySettings,data.looseCharms),[data.trophies,data.trophySettings,data.looseCharms]);
 if(!best)return null;
 return <article className="answerCard">
  <h2>Top {best.trophies.length} Gavels to display</h2>
  <p className="muted">With current charms · +{num(placedCharmLuck(best.trophies))}% general Luck</p>
  <PlacedCheck best={best.trophies} trophies={data.trophies}/>
  <ol className="gavelRecommendations">{best.trophies.map(t=><li key={t.id}>
   {onEdit?<button className="link" onClick={()=>onEdit(structuredClone(t))}><strong>{t.name}</strong></button>:<strong>{t.name}</strong>}
   <small>{effectiveTrophyModifiers(t).map(m=>`${m.mutation} +${num(m.boostPct)}%`).join(' · ')}</small>
   <small>{charmLabel(t)}</small>
  </li>)}</ol>
  <details className="compactDetails"><summary>Why these four?</summary><small>Preserves Mosaic Luck first, then compares mutation boosts using value weights. This is a comparison score, not a drop-rate or profit prediction.</small></details>
  {move&&<details className="compactDetails"><summary>Possible upgrade · {move.cost} gems</summary>
   <p>{move.spare?'Attach':'Move'} {move.charm.type} Charm {move.charm.value>0?`+${move.charm.value}%`:''} from {move.spare?'your spare charms':move.from.name} to {move.to.name}, then display {move.to.name} instead of {move.from.name}. Keeps +{move.luck}% Mosaic Luck and improves the mutation comparison score.</p>
   <small>Requires the destination gavel’s charm slot to be unlocked. Removal is reported free; attachment costs 50 gems. Your recorded arrangement stays unchanged until you edit it.</small>
  </details>}
 </article>;
}

/**
 * Whether the Gavels the Ally saw placed on the plot are the ones to display. Only Gavels it has
 * seen there count as placed, so one not seen yet is named as "not seen", not as missing.
 */
export function PlacedCheck({best,trophies}:{best:GavelTrophy[];trophies:GavelTrophy[]}){
 const placed=trophies.filter(t=>t.location==='plot');
 if(!placed.length)return null;
 const ids=new Set(best.map(t=>t.id));
 const extra=placed.filter(t=>!ids.has(t.id)),missing=best.filter(t=>t.location!=='plot');
 if(!extra.length&&!missing.length)return <p className="note placedCheck">These are the Gavels on your plot ✓</p>;
 const names=(list:GavelTrophy[])=>list.map(t=>t.name).join(', ');
 if(extra.length&&missing.length)return <div className="notice placedCheck" role="status">On your plot, display {names(missing)} instead of {names(extra)}.</div>;
 if(extra.length)return <div className="notice placedCheck" role="status">{names(extra)} {extra.length===1?'is':'are'} on your plot but not in the top {best.length}.</div>;
 return <p className="note placedCheck">Not seen on your plot yet: {names(missing)}. <small className="muted">The Ally notes a placed Gavel when you hover it.</small></p>;
}
