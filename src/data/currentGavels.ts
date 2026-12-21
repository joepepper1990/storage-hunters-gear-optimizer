import type { GavelTrophy, GavelCharm } from '../types';
/** The owner's complete gavels of 21 Dec 2026 (photos IMG_9181–9199): 4 placed on the plot, 10 in the
 * inventory. The placed Limited gavel's tooltip reads "Rainbow +67% (Clover +27%)": Rainbow 40 plus the
 * Clover's 27 (owner confirmed). Placed gavels' stars, values and conditions were not shown. */
export function currentGavels():GavelTrophy[] {
 type Row=[string,Array<[string,number]>,GavelCharm|undefined,{stars?:number;value?:number;condition?:number;placed?:boolean}];
 const rows:Row[]=[
 ['Gavel Trophy [Secret][Corrupted]',[['Secret',132],['Corrupted',91]],{type:'Mosaic',value:25},{placed:true}],
 ['Gavel Trophy [Limited][Rainbow]',[['Rainbow',40]],{type:'Clover',value:27},{placed:true}],
 ['Gavel Trophy [Secret][Silver]',[['Secret',113],['Silver',76]],{type:'Magnifier',value:0},{placed:true,value:5643,condition:59}],
 ['Gavel Trophy [Hologram][Chrome]',[['Hologram',157],['Chrome',76]],{type:'Star',value:1},{placed:true}],
 ['Hologram Gavel',[['Hologram',124],['Chrome',123],['Diamond',34]],{type:'Star',value:1},{stars:2,value:87091.2,condition:74}],
 ['Red Gavel #2',[['Secret',39],['Hologram',57]],undefined,{stars:2,value:45360,condition:74}],
 ['Gavel Trophy [Tiny][Rainbow]',[['Tiny',148],['Rainbow',62]],{type:'Clover',value:28},{stars:3,value:17760,condition:72}],
 ['Blue Gavel',[['Void',147],['Gold',146]],undefined,{stars:2,value:8505,condition:75}],
 ['Gavel Trophy [Secret]',[['Secret',73]],undefined,{stars:2,value:3348,condition:98}],
 ['Gavel Trophy [Void]',[['Void',86]],{type:'Stopwatch',value:25},{stars:1,value:1521.45,condition:57}],
 ['Gavel Trophy [Secret][Corrupted][Silver]',[['Secret',112],['Corrupted',46],['Silver',121]],undefined,{stars:2,value:37584,condition:82}],
 ['Gavel Trophy [Void][Corrupted]',[['Void',125],['Corrupted',198]],undefined,{stars:3,value:19656,condition:84}],
 ['Gavel Trophy [Secret][Gold]',[['Secret',173],['Gold',157]],undefined,{stars:2,value:11394,condition:61}],
 ['Gavel Trophy [Secret][Silver] #2',[['Secret',99],['Silver',58]],undefined,{stars:2,value:6291,condition:83}]
 ];
 return rows.map(([name,rolls,charm,o],i)=>({id:`owner-20261221-gavel-${i}`,name,modifiers:rolls.map(([mutation,boostPct])=>({mutation,boostPct})),
  ...(charm?{charm}:{}),...(o.value!==undefined?{displayedValue:o.value}:{}),...(o.condition!==undefined?{conditionPct:o.condition}:{}),
  ...(o.stars!==undefined?{gradeStars:o.stars}:{}),location:o.placed?'plot' as const:'inventory' as const,
  favourite:false,createdAt:'2026-12-21T00:00:00Z',updatedAt:'2026-12-21T00:00:00Z'}));
}
/** Spare charms of 21 Dec 2026: three Mosaic (15, 15, 13) and two Clover (25, 19). */
export function currentLooseCharms():GavelCharm[]{
 return [{type:'Mosaic',value:15},{type:'Mosaic',value:15},{type:'Mosaic',value:13},{type:'Clover',value:25},{type:'Clover',value:19}];
}

export function reconcileCurrentGavels(existing:GavelTrophy[]):GavelTrophy[]{
 const unused=[...existing];
 const signature=(t:GavelTrophy)=>t.modifiers.map(m=>`${m.mutation}:${m.boostPct}`).sort().join('|');
 return currentGavels().map(next=>{
  const index=unused.findIndex(old=>signature(old)===signature(next));
  if(index<0)return next;
  const [old]=unused.splice(index,1);
  return {...next,id:old.id,favourite:old.favourite,createdAt:old.createdAt,
   ...(next.displayedValue===undefined&&old.displayedValue!==undefined?{displayedValue:old.displayedValue}:{}),
   ...(next.conditionPct===undefined&&old.conditionPct!==undefined?{conditionPct:old.conditionPct}:{}),
   ...(next.gradeStars===undefined&&old.gradeStars!==undefined?{gradeStars:old.gradeStars}:{})};
 });
}
