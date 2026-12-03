// @vitest-environment jsdom
import {useState} from 'react';
import {afterEach,expect,it} from 'vitest';
import {makeEmptyData,ZERO_STATS} from '../defaults';
import {buildGearLoadouts} from '../engine/gearLoadouts';
import {cleanup,render,type} from '../test/dom';
import {Home} from './Home';
afterEach(cleanup);
it('links both slider outputs to achievable stats without editable passive assumptions',async()=>{
 const initial=makeEmptyData();const item=(id:string,slot:'Head'|'Back'|'Wrist',luck:number,arrowReduction:number)=>({id,name:id,baseName:id,slot,stats:{...ZERO_STATS,luck,arrowReduction},authenticated:false,authentication:{kind:'None' as const,effect:'',value:0},favourite:false,createdAt:'',updatedAt:''});
 initial.gear=[item('fast','Head',100,125),item('slow','Head',20,160),item('b','Back',0,0),item('w','Wrist',0,0)];
 function Harness(){const [data,setData]=useState(initial);return <Home data={data} setData={setData} best={buildGearLoadouts(data.gear,data.settings).main} view={{ready:true,keep:[],discard:[],gavelDiscard:[]}} onOpen={()=>{}} onAdd={()=>{}}/>;}
 const root=await render(<Harness/>);const arrow=root.querySelector<HTMLInputElement>('#arrow-target')!;const luck=root.querySelector<HTMLInputElement>('#luck-target')!;
 expect(arrow.value).toBe('120');expect(luck.value).toBe('100');expect(root.querySelector('.heroLuck strong')?.textContent).toBe('100%');
 await type(luck,'20');expect(arrow.value).toBe('120');expect(root.querySelector('.heroLuck strong')?.textContent).toBe('20%');
 await type(arrow,'150');expect(luck.value).toBe('20');expect(root.querySelector('.heroLuck strong')?.textContent).toBe('20%');
 // The slider runs from 0 to the highest Arrow a set reaches (here 160), and any value in it is kept.
 expect(arrow.min).toBe('0');expect(arrow.max).toBe('160');
 await type(arrow,'30');expect(arrow.value).toBe('30');expect(root.querySelector('.heroLuck strong')?.textContent).toBe('100%');
 expect(root.querySelector('[aria-label="Golden Hour Luck"]')).toBeNull();
 expect(root.querySelectorAll('input[type=number],select')).toHaveLength(0);
});
