(()=>{
const res=window.rowsResult={checks:[]};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const state=()=>stream.getState();
const topOf=()=>gallery.getBoundingClientRect().top+scrollY;
const day=()=>state().blocks.reduce((a,b)=>a.itemCount>b.itemCount?a:b);
function measure(){
 const cards=[...document.querySelectorAll('#gallery .media-card')];
 const visible=cards.filter(c=>{const b=c.getBoundingClientRect();return b.bottom>119&&b.top<innerHeight-42});
 const ready=visible.filter(c=>c.querySelector('img')?.naturalWidth && (c.classList.contains('is-loaded')||c.classList.contains('has-poster')));
 const bad=ready.filter(c=>c.dataset.filename!==state().items[c.dataset.streamIndex]?.name);
 return {dom:cards.length,visible:visible.length,ready:ready.length,bad:bad.length,
   errors:cards.filter(c=>c.matches('.has-error,.poster-error')).length,
   header:document.elementFromPoint(innerWidth/2,83)?.closest('.day-header')?.innerText.split('\n')[0]};
}
async function settle(tag){
 const start=performance.now();
 for(let i=0;i<100;i++){
   await wait(55);
   const stat=measure();
   if(stat.visible && stat.ready===stat.visible && !stat.bad && !stat.errors){
     res.checks.push({tag,...stat,ms:Math.round(performance.now()-start)});return;
   }
 }
 throw Error(tag+' '+JSON.stringify(measure()));
}
async function route(name,delta,steps,interval){
 const stats=[];let last=performance.now();
 for(let i=0;i<steps;i++){
   scrollBy(0,delta);await wait(interval);
   const t=performance.now();
   stats.push({...measure(),elapsed:t-last});last=t;
 }
 res[name]={maxNodes:Math.max(...stats.map(s=>s.dom)),ms:Math.round(performance.now()-last+stats.reduce((n,s)=>n+s.elapsed,0)),
   readyPct:Math.round(100*stats.reduce((a,b)=>a+b.ready,0)/stats.reduce((a,b)=>a+b.visible,0))};
 await settle(name);
}
(async()=>{
 await settle('top');
 const d=day();
 res.day=[d.key,d.itemCount];res.total=state().total;
 const target=topOf()+state().tops[state().blocks.indexOf(d)]+state().metrics.rowHeight*8;
 scrollTo(0,target);
 await settle('large day');
 await route('normal',42,32,48);
 await route('fast',182,18,30);
 await route('reverse',-182,18,30);
 await route('return',-42,32,48);
 const anchor=()=>document.elementFromPoint(300,145)?.closest('.media-card')?.dataset.streamIndex;
 const before=anchor();
 document.getElementById('justified').click();
 await wait(450);await settle('original ratios');
 res.anchor=[before,anchor()];
 await route('ratios',105,18,38);
 controls.size.value='120';controls.size.dispatchEvent(new Event('input'));
 await wait(250);await settle('resize');
 document.getElementById('square').click();
 controls.size.value='165';controls.size.dispatchEvent(new Event('input'));
 await wait(250);await settle('square');
 scrollTo(0,document.documentElement.scrollHeight);
 await wait(250); await settle('last');
 res.last=[...document.querySelectorAll('#gallery .media-card')].at(-1)?.dataset.streamIndex;
 await wait(500);
 const info=await (await fetch('/api/cache')).json();
 res.thumbnails=info.thumbnails;
 res.metadata={chunks:state().chunks.size,items:state().loaded.size,fromIndex:state().fromIndex};
})().catch(e=>res.error=String(e)).finally(()=>window.rowsDone=true);
})();
