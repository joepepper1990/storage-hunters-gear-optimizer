import {useMemo} from 'react';
import {optimise} from '../engine/optimizer';
import {arrowBandDistance} from '../engine/scoring';
import {ARROW_MINIMUM} from '../engine/arrowMinimum';
import {optimiseTrophies,placedCharmLuck} from '../engine/trophies';
import type {GearLoadoutCollection,GearLoadoutResult} from '../engine/gearLoadouts';
import {GradeAdvice} from '../components/GradeAdvice';
import type {CertificateQueue} from '../engine/certificateQueue';
import type {AppData} from '../types';
import {itemTitle,num,type SetData} from '../ui';
import {BestSetCards,type EquipmentView} from './Equipment';
import {NextCertificate} from './Certificates';

export function Home({data,setData,best,loadouts,view,queue,onOpen}: {
 data:AppData;setData:SetData;best?:GearLoadoutResult;loadouts?:GearLoadoutCollection;view:EquipmentView;queue?:CertificateQueue;
 onOpen:(screen:'Equipment'|'Certificates'|'Settings')=>void;onAdd:()=>void;
}) {
 const gavels=useMemo(()=>optimiseTrophies(data.trophies,data.trophySettings)[0],[data.trophies,data.trophySettings]);
 const charmLuck=gavels?placedCharmLuck(gavels.trophies):0;
 const all=useMemo(()=>optimise(data.gear,data.settings,Math.max(1,data.gear.length**3)),[data.gear,data.settings]);
 const eligible=useMemo(()=>{const min=all.length?Math.min(...all.map(c=>arrowBandDistance(c.stats.arrowReduction,data.settings))):0;return all.filter(c=>Math.abs(arrowBandDistance(c.stats.arrowReduction,data.settings)-min)<1e-9);},[all,data.settings]);
 const bounds=useMemo(()=>({min:eligible.length?Math.min(...eligible.map(c=>c.stats.luck)):0,max:eligible.length?Math.max(...eligible.map(c=>c.stats.luck)):0,arrow:all.length?Math.max(...all.map(c=>c.stats.arrowReduction)):ARROW_MINIMUM}),[all,eligible]);
 const alternatives=useMemo(()=>{
   const seen=new Set<number>();const rows=[];
   for(const c of all){if(c.stats.arrowReduction===best?.stats.arrowReduction||seen.has(c.stats.arrowReduction))continue;seen.add(c.stats.arrowReduction);rows.push(c);if(rows.length===3)break;}
   return rows;
 },[all,best?.stats.arrowReduction]);
 const target=data.settings.arrowTargetMin;
 const shownArrow=target;
 const luckTarget=data.settings.goalMode==='luck'?data.settings.luckTarget??best?.stats.luck??0:best?.stats.luck??0;
 const changeArrow=(v:number)=>setData({...data,settings:{...data.settings,goalMode:'arrow',arrowTargetMin:v,arrowTargetMax:v}});
 const arrowMax=Math.max(bounds.arrow,target);
 const changeLuck=(v:number)=>setData({...data,settings:{...data.settings,goalMode:'luck',luckTarget:v}});
 return <section aria-labelledby="home-heading" className="homeScreen">
  <div className="pageHeading"><div><span className="eyebrow">Auction setup</span><h1 id="home-heading">Make every bid count.</h1></div><span className="livePill">Your gear</span></div>
  <AllyBanner data={data} onOpen={()=>onOpen('Settings')}/>
  <article className="heroStats" aria-label="Current auction stats">
   <div className="heroLuck"><span>Luck <small>gear + charms</small></span><strong>{num((best?.stats.luck??0)+charmLuck)}<em>%</em></strong></div>
   <div className="heroMetrics"><div><span>Arrow reduction</span><strong>{num(best?.stats.arrowReduction??0)}%</strong></div><div><span>Bid zone</span><strong>+{num(best?.stats.zone??0)}%</strong></div></div>
  </article>
  <article className="answerCard targetControls">
   <div className="sectionTitle"><strong>Find your balance</strong><span className="chip">{data.settings.goalMode==='luck'?'Explore Luck':'Max Luck'}</span></div>
   <label htmlFor="arrow-target">Arrow minimum <output>{num(shownArrow)}%</output></label>
   <input id="arrow-target" type="range" min="0" max={arrowMax} step="1" value={shownArrow} disabled={!all.length} onChange={e=>changeArrow(Number(e.target.value))}/>
   <div className="rangeEnds"><span>0% min</span><span>{num(arrowMax)}% max</span></div>
   <label htmlFor="luck-target">Gear Luck <output>{num(Math.max(bounds.min,Math.min(bounds.max,luckTarget)))}%</output></label>
   <input id="luck-target" type="range" min={bounds.min} max={bounds.max} step="0.1" value={Math.max(bounds.min,Math.min(bounds.max,luckTarget))} disabled={bounds.min===bounds.max} onChange={e=>changeLuck(Number(e.target.value))}/>
   <div className="rangeEnds"><span>{num(bounds.min)}% min</span><span>{num(bounds.max)}% max</span></div>
   <small className="balanceHint">Meet the Arrow minimum → Luck → Bid Zone</small>
   <details className="compactDetails"><summary>Bonus assumptions</summary><ul className="plainList"><li>Golden Hour: +100% at maximum</li><li>Droughtbreaker: 0 stacks</li><li>Intermission: 0% · one-auction boost excluded</li><li>Charms: +{num(charmLuck)}% · separate from gear slider</li></ul></details>
  </article>
  <div className="sectionTitle"><h2>Best Set</h2><button className="link" onClick={()=>onOpen('Equipment')}>Manage →</button></div>
  <WornCheck data={data} best={best}/>
  <BestSetCards best={best}/>
  <details className="drawer"><summary>Alternative sets</summary>{alternatives.map(c=><div className="alternativeRow" key={[c.head.id,c.back.id,c.wrist.id].join('|')}><strong>{num(c.stats.luck)}% Luck · {num(c.stats.arrowReduction)}% Arrow</strong><small>{[c.head,c.back,c.wrist].map(itemTitle).join(' / ')}</small></div>)}</details>
  {loadouts&&<GradeAdvice data={data} loadouts={loadouts}/>}
  <NextCertificate row={queue?.rows[0]} computing={!queue} hasCertificates={data.ownedCertificates.some(c=>c.quantity>0)} more={<button className="link" onClick={()=>onOpen('Certificates')}>View certificates →</button>}/>
  <button className="inventoryShortcut" onClick={()=>onOpen('Equipment')}><span>Equipment <small>{data.gear.length} pieces · {data.trophies.length} gavels</small></span><strong>{view.ready?`${view.discard.length+view.gavelDiscard.length} discardable`:'Checking…'} →</strong></button>
 </section>;
}

/** What the Ally companion did by itself today and what still needs the owner. */
export function AllyBanner({data,onOpen}:{data:AppData;onOpen:()=>void}){
  const proposals=data.companionInbox?.proposals??[];
  // New items only wait for their panel to be read in game; everything else needs a decision.
  const toOpen=proposals.filter(p=>p.kind==='new-item').length;
  const pending=proposals.length-toOpen;
  const since=Date.now()-24*3600e3;
  const done=(data.companionInbox?.applied??[]).filter(a=>Date.parse(a.at)>=since).length;
  if(!pending&&!done&&!toOpen)return null;
  const parts=[done?`${done===1?'1 change':`${done} changes`} made automatically today`:'',pending?`${pending===1?'1 needs':`${pending} need`} you`:'',
    toOpen?`${toOpen===1?'1 new item':`${toOpen} new items`} to open in game`:''].filter(Boolean);
  return <div className="notice" role="status">Ally: {parts.join(' · ')} <button className="link" onClick={onOpen}>{pending?'Review →':'See →'}</button></div>;
}

/**
 * Whether the set worn in game is the Best Set, from the TOTAL BONUSES box the Ally last read
 * (Arrow and Luck totals). Within 1% counts as the same, since the box rounds.
 */
export function WornCheck({data,best}:{data:AppData;best?:GearLoadoutResult}){
  const worn=data.companionInbox?.worn;
  if(!best)return null;
  const at=(t:string)=>new Date(t.length===17?t.replace('Z',':00Z'):t);
  // The pieces the Accessories tab showed as EQUIPPED, where each is still recorded.
  const slots=[['Head',best.head],['Back',best.back],['Wrist',best.wrist]] as const;
  const pieces=data.companionInbox?.wornPieces??{};
  const wearing=slots.map(([slot,want])=>({slot,want,piece:pieces[slot],item:data.gear.find(g=>g.id===pieces[slot]?.id)}));
  const known=wearing.filter(w=>w.item);
  const swaps=known.filter(w=>w.item!.id!==w.want.id);
  const swapText=swaps.map(w=>`${itemTitle(w.want)} instead of ${itemTitle(w.item!)}`).join(', ');
  const latestPiece=known.reduce<string|undefined>((m,w)=>!m||w.piece!.seenAt>m?w.piece!.seenAt:m,undefined);
  // The totals are the latest word on the whole set unless every piece was seen since.
  if(known.length===3&&(!worn||known.every(w=>w.piece!.seenAt>=worn.seenAt))){
    const when=at(latestPiece!).toLocaleString();
    if(!swaps.length)return <p className="note wornCheck">You're wearing your Best Set ✓ <small className="muted">(seen {when})</small></p>;
    return <div className="notice wornCheck" role="status">Not your Best Set: wear {swapText}. <small className="muted">(seen {when})</small></div>;
  }
  if(!worn)return null;
  const when=at(worn.seenAt).toLocaleString();
  const same=Math.abs(worn.luck-best.stats.luck)<=1&&Math.abs(worn.arrowReduction-best.stats.arrowReduction)<=1;
  if(same)return <p className="note wornCheck">You're wearing your Best Set ✓ <small className="muted">(seen {when})</small></p>;
  // Name exact swaps for the slots whose worn piece is known; otherwise the whole set.
  const advice=swaps.length?`Wear ${swapText}${known.length<3?`, and check ${wearing.filter(w=>!w.item).map(w=>itemTitle(w.want)).join(' / ')}`:''}.`:`Wear ${slots.map(([,g])=>itemTitle(g)).join(' / ')}.`;
  return <div className="notice wornCheck" role="status">You're wearing {num(worn.arrowReduction)}% Arrow · {num(worn.luck)}% Luck, not your Best Set ({num(best.stats.arrowReduction)}% Arrow · {num(best.stats.luck)}% Luck). {advice} <small className="muted">(seen {when})</small></div>;
}
