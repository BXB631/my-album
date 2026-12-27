'use strict';
// Run with Node 24 and an installed Chrome. Uses a new profile and synthetic gallery.
const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const assert = require('node:assert/strict');
const wait = require('node:timers/promises').setTimeout;
const dir = fs.mkdtempSync(path.join(__dirname,'timeline-'));
const root = path.join(dir,'photos');
Object.assign(process.env,{MY_ALBUM_DATA_DIR:path.join(dir,'data'),MY_ALBUM_CACHE_DIR:path.join(dir,'cache'),MY_ALBUM_DEFAULT_PHOTOS:root});
delete process.env.ALBUM3_TOKEN;
const {startServer} = require('../../程序/gallery/server');
const media = require('../../程序/gallery/lib/media');
const browser = spawn(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless=new','--no-first-run','--no-default-browser-check','--disable-background-networking',
   '--user-data-dir='+path.join(dir,'profile'),'--window-size=1280,800','--remote-debugging-pipe','about:blank'],
  {windowsHide:true,stdio:['ignore','ignore','ignore','pipe','pipe']});
const pending = new Map();
let serial=0, sessionId, server, buffer='';
browser.stdio[4].setEncoding('utf8').on('data',chunk=>{
  const parts=(buffer+chunk).split('\0');
  buffer=parts.pop();
  for(const part of parts){
    const message=JSON.parse(part);
    if(message.method==='Runtime.exceptionThrown')console.error(message.params.exceptionDetails.exception?.description);
    if(pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
  }
});
function command(method,params={}) {
  return new Promise((resolve,reject)=>{
    const id=++serial;
    const timer=setTimeout(()=>reject(Error('Timeout '+method)),6000);
    pending.set(id,m=>{clearTimeout(timer);m.error?reject(Error(m.error.message)):resolve(m.result);});
    browser.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0');
  });
}
async function js(expression){
  const data=await command('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
  if(data.exceptionDetails)throw Error(data.exceptionDetails.exception.description);
  return data.result.value;
}
async function until(condition){
  for(let i=0;i<100;i++){await wait(50);if(await js(condition))return;}
  throw Error(condition);
}
async function main(){
  for(const period of ['2023-12','2024-01','2024-02','2025-03']){
    const folder=path.join(root,period);
    fs.mkdirSync(folder,{recursive:true});
    for(let i=0;i<40;i++){
      const day=String(1+Math.floor(i/8)).padStart(2,'0');
      fs.copyFileSync(path.join(__dirname,'../../程序/gallery/assets/icon.png'),
        path.join(period==='2025-03' && i===0 ? root : folder,period+'-'+day+'_12_00_00_'+(i%2?'odd':'even')+i+'.png'));
    }
  }
  const info=await startServer({port:0});
  server=info.server;
  const {targetId}=await command('Target.createTarget',{url:'about:blank'});
  sessionId=(await command('Target.attachToTarget',{targetId,flatten:true})).sessionId;
  await command('Runtime.enable');
  await command('Page.navigate',{url:'http://127.0.0.1:'+info.port+'/'});
  await until('!!document.querySelector("[data-folder=\'2024-01\']")');
  const toggleYear = 'document.querySelector("[aria-controls=months-2024] .folder-count").click()';
  assert.equal(await js('document.querySelectorAll(".is-year svg,.year-toggle").length'),0);
  assert.equal(await js('document.getElementById("months-2024").hidden'),true);
  await js(toggleYear);
  await until('stream.visibleDates()?.first === "2024-01-01"');
  const yearTop = await js('scrollY');
  assert.ok(yearTop > 0);
  assert.equal(await js('document.querySelector("[aria-controls=months-2024]").ariaExpanded'), 'true');
  await js('scrollBy(0,100)');
  const beforeCollapse = await js('scrollY');
  await js(toggleYear);
  assert.deepEqual(await js('[document.getElementById("months-2024").hidden,scrollY]'),[true,beforeCollapse]);
  await js('document.querySelector("[data-folder=\'year-2024\'] .folder-label").click()');
  await until('scrollY === '+yearTop);
  await until('stream.visibleDates()?.first === "2024-01-01"');
  assert.equal(await js('document.getElementById("months-2024").hidden'),false);
  assert.deepEqual(await js('[stream.getState().filter,stream.getState().total]'),['all',160]);
  const page=await media.viewerPage({filter:await js('stream.getState().filter'),id:(await media.viewerList('all'))[40].id});
  assert.equal(page.total,160);
  assert.equal(page.items[39-page.start].monthKey,'2023-12');
  assert.equal(page.items[40-page.start].monthKey,'2024-01');
  const [x,y]=await js('(()=>{const r=document.querySelector(".date-thumb").getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()');
  const mouse=(type,top)=>command('Input.dispatchMouseEvent',{type,x,y:top,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1});
  await mouse('mousePressed',y);
  await mouse('mouseMoved',y+155);
  await until('document.querySelector("#dateRail.show-dates") && stream.visibleDates()?.first.startsWith("2024-02")');
  await wait(150);
  const text=await js('document.querySelector(".date-bubble").textContent');
  assert.equal(text,await js('formatVisibleDates(stream.visibleDates())'));
  console.log('drag',text);
  const boundaryY=await js(`(()=>{
    const state=stream.getState();
    const rail=document.querySelector('#dateRail').getBoundingClientRect();
    const thumb=document.querySelector('.date-thumb').getBoundingClientRect();
    const max=document.documentElement.scrollHeight-innerHeight;
    const next=state.days.findIndex(d=>d.key==='2024-01-01');
    return rail.top+thumb.height/2+(rail.height-thumb.height)*(state.tops[next]-220)/max;
  })()`);
  await mouse('mouseMoved',boundaryY);
  await until('document.querySelector(".date-bubble").textContent==="2023年12月5日 – 2024年1月2日" || document.querySelector(".date-bubble").textContent==="2023年12月5日 – 2024年1月1日"');
  console.log('year boundary',await js('document.querySelector(".date-bubble").textContent'));
  await mouse('mouseReleased',boundaryY);
  await until('!document.querySelector("#dateRail.show-dates")');
  await js('document.querySelector("#justified").click();document.querySelector("#order").click()');
  await until('stream.getState().phase==="ready" && stream.getState().days[0].key==="2025-03-05"');
  await js('document.querySelector("[data-folder=\'2024-02\']").click()');
  await until('stream.visibleDates()?.first === "2024-02-05"');
  assert.equal(await js('formatVisibleDates({first:"2024-02-05",last:"2024-02-05"})'),'2024年2月5日');
  assert.equal(await js('formatVisibleDates({first:"2024-02-01",last:"2024-01-31"})'),'2024年2月1日 – 1月31日');
  await js('controls.search.value="odd";updateView()');
  await until('stream.getState().total===80 && stream.getState().phase==="ready"');
  await js('document.querySelector("[data-folder=\'2024-01\']").click()');
  await until('stream.visibleDates()?.first === "2024-01-05"');
  assert.deepEqual(await js('[stream.getState().filter,stream.getState().total]'),['all|all|desc|odd',80]);
  const top = await js('scrollY');
  const enter = 'document.querySelector("[data-folder=unclassified]").click()';
  for (const action of [enter,'document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))']) {
    await js(enter);
    await until('stream.getState().phase==="ready" && stream.getState().total===1 && activeFolder===\'unclassified\'');
    assert.equal(await js('!!document.querySelector("[data-folder=year-2024]")'),true);
    if (action === enter) {
      await js('controls.sort.click()');
      await until('stream.getState().phase==="ready" && stream.getState().filter==="unclassified"');
    }
    await js(action);
    await until('stream.getState().total===80 && stream.getState().phase==="ready" && activeFolder===\'all\'');
    assert.deepEqual(await js('[stream.getState().filter,scrollY]'),['all|all|desc|odd',top]);
  }
  await js(enter);
  await until('stream.getState().total===1');
  await js('document.querySelector("[data-folder=year-2023]").click()');
  await until('stream.getState().total===80 && stream.visibleDates()?.first==="2023-12-05"');
  console.log('PASS year toggle, unclassified return via second click, Escape and year jump');
  console.log('PASS year/month jumps, viewer across years, date rail drag and fade, descending, search, both layouts');
}
main().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{
  sessionId=undefined;
  await command('Browser.close').catch(()=>browser.kill());
  if(browser.exitCode===null)await Promise.race([new Promise(r=>browser.once('exit',r)),wait(1500)]);
  media.clearLibraryCache();
  server?.close();
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:4});
});
