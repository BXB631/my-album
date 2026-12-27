(() => {
  const $ = id => document.getElementById(id);
  const root = document.documentElement;
  const pane = $('preferences');
  const open = document.querySelector('.prefs');
  const host = window.lumeraFrame && window.chrome?.webview;
  const tabs = [...pane.querySelectorAll('[data-page]')];
  const under = document.querySelectorAll('.rail,.tools,.timeline,.status');
  let current = 'general';
  const toggle = (el, active) => el.setAttribute('aria-pressed', String(active));
  const pressed = el => el.getAttribute('aria-pressed') === 'true';

  function libraryControls() {
    for (const button of pane.querySelectorAll('[data-sort]')) toggle(button, button.dataset.sort === (descending ? 'desc' : 'asc'));
    for (const button of pane.querySelectorAll('[data-layout]')) toggle(button, pressed($(button.dataset.layout)));
    $('gridSize').value = controls.size.value;
    $('gridSize').nextElementSibling.textContent = controls.size.value + ' px';
  }
  function show(page) {
    current = page;
    for (const tab of tabs) {
      const on = tab.dataset.page === page;
      tab.setAttribute('aria-current', on ? 'page' : 'false');
      $(tab.dataset.page).hidden = !on;
    }
    pane.querySelector('.settings-scroll').scrollTop = 0;
    if (page === 'storage') refresh();
    if (page === 'library') libraryControls();
  }
  for (const tab of tabs) tab.onclick = () => show(tab.dataset.page);
  $('manageStorage').onclick = () => { show('storage'); pane.querySelector('[aria-current=page]').focus(); };
  open.onclick = event => {
    stopHover();
    pane.hidden = false;
    root.classList.add('in-settings');
    under.forEach(el => el.inert = true);
    open.setAttribute('aria-expanded', 'true');
    show(current);
    if (event.isTrusted && !event.detail) $('backLibrary').focus({preventScroll:true});
  };
  function close() {
    pane.hidden = true;
    root.classList.remove('in-settings');
    under.forEach(el => el.inert = false);
    open.setAttribute('aria-expanded', 'false');
    open.focus({preventScroll:true});
  }
  $('backLibrary').onclick = close;
  document.addEventListener('keydown', e => {
    if (!pane.hidden && e.key === 'Escape' && !$('confirmClean').open) {
      e.preventDefault();
      close();
    }
  });
  for (const btn of pane.querySelectorAll('[data-sort]')) btn.onclick = () => {
    if (!pressed(btn)) controls.sort.click();
    libraryControls();
  };
  for (const btn of pane.querySelectorAll('[data-layout]')) btn.onclick = () => {
    $(btn.dataset.layout).click();
    libraryControls();
  };
  $('gridSize').oninput = () => {
    controls.size.value = $('gridSize').value;
    controls.size.dispatchEvent(new Event('input'));
    libraryControls();
  };
  toggle($('hoverEnabled'), localStorage.getItem('lumera.hover') !== 'off');
  $('hoverEnabled').onclick = () => {
    const on = !pressed($('hoverEnabled'));
    toggle($('hoverEnabled'), on);
    localStorage.setItem('lumera.hover', on ? 'on' : 'off');
  };

  const colors = [
    ['香槟金',35,36,65], ['雾霾蓝',210,30,70], ['鼠尾草绿',145,18,65],
    ['暮紫',270,22,70], ['陶土橙',18,38,65], ['石墨灰',0,0,70]
  ];
  const {defaults,look,system,paint:paintTheme,asHex,rgb} = window.lumeraTheme;
  function apply(save=true) {
    const {palette,light} = paintTheme();
    host?.postMessage('theme:'+['text','muted','accent','rail','background','line','field'].map(k=>palette[k]).join(','));
    for (const button of pane.querySelectorAll('[data-theme]')) toggle(button,button.dataset.theme===look.mode);
    for (const [i,button] of [...$('presets').children].entries()) toggle(button,
      colors[i].slice(1).join() === [look.hue,look.sat,look.lum].join());
    for (const id of ['hue','sat','lum','shade']) {
      $(id).value=look[id];
      $(id).nextElementSibling.textContent=look[id]+(id==='hue'?'°':'%');
    }
    $('colorValue').textContent=palette.swatch.toUpperCase();
    $('shade').disabled=light;
    $('darkLevel').style.opacity=light?'.55':'1';
    toggle($('tint'),look.tint);
    if(save) localStorage.setItem('lumera.look',JSON.stringify(look));
  }
  for (const [name,hue,sat,lum] of colors) {
    const b=document.createElement('button');
    const dot=document.createElement('i');
    dot.style.background=asHex(rgb(hue,sat,lum));
    b.append(dot,name);
    b.onclick=()=>{Object.assign(look,{hue,sat,lum});apply();};
    $('presets').append(b);
  }
  for (const b of pane.querySelectorAll('[data-theme]')) b.onclick=()=>{look.mode=b.dataset.theme;apply();};
  for (const id of ['hue','sat','lum','shade']) $(id).oninput=()=>{look[id]=+$(id).value;apply();};
  $('tint').onclick=()=>{look.tint=!look.tint;apply();};
  $('resetLook').onclick=()=>{Object.assign(look,defaults);apply();};
  system.addEventListener('change',()=>apply(false));
  apply(false);

  let busy=false, info=null, web=null, confirmAction;
  const names={thumbnails:'缩略图与视频封面',previews:'图片兼容预览',videos:'视频与实况转码',web:'网页缓存',all:'全部缓存'};
  const buttons=[...pane.querySelectorAll('[data-clear]')];
  function notice(text,error=false) {
    $('storageNotice').textContent=text;
    $('storageNotice').classList.toggle('error',error);
  }
  function paint() {
    $('refreshUsage').disabled=busy || indexesBusy;
    $('quota').disabled=busy||!info;
    if(info){
      $('quota').value=info.limit;
      $('usage').textContent=formatBytes(info.bytes);
      $('capacity').textContent=' / '+$('quota').selectedOptions[0].textContent;
      ['thumbnails','previews','videos'].forEach((key,i)=>{
        $(key+'Size').textContent=formatBytes(info[key].bytes);
        const segment = pane.querySelectorAll('.meter i')[i];
        segment.style.width = info[key].bytes/Math.max(info.bytes,info.limit*1048576)*100+'%';
        segment.style.minWidth = info[key].bytes ? '2px' : '0';
      });
    }
    $('webSize').textContent=web===null?'—':formatBytes(web);
    for(const button of buttons) {
      const key=button.dataset.clear;
      const bytes=key==='all'?(info?.bytes||0)+(web||0):key==='web'?web:info?.[key]?.bytes;
      button.disabled=busy || !bytes;
    }
  }
  $('webRow').hidden=$('webHint').hidden=!host;
  function browserCache(clear) {
    if (!host) return Promise.resolve({bytes:0});
    return new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>finish(),20000);
      function finish(result) {
        clearTimeout(timeout);
        host.removeEventListener('message',receive);
        if (result) resolve(result);
        else reject(new Error('网页缓存读取失败'));
      }
      function receive(event) {
        if(typeof event.data!=='string'||!event.data.startsWith('cache:'))return;
        const [,bytes,failed]=event.data.split(':');
        finish({bytes:+bytes, skipped:+failed});
      }
      host.addEventListener('message',receive);
      host.postMessage(clear?'cache:clear':'cache:size');
    });
  }
  let indexesBusy=false;
  function indexNotice(text,error=false) {
    $('indexNotice').textContent=text;
    $('indexNotice').classList.toggle('error',error);
  }
  function renderIndexes({bytes,folders}) {
    $('indexUsage').textContent=folders.length+' 个文件夹 · 数据库 '+formatBytes(bytes);
    $('indexList').replaceChildren(...folders.map(folder=>{
      const row=document.createElement('div');
      row.className='index-entry';
      row.setAttribute('role','listitem');
      row.innerHTML='<svg class="ic" aria-hidden="true"><use href="#i-folder"/></svg>'+
        '<div class="index-details"><strong></strong><p></p></div>'+
        '<span class="index-size"></span><button class="soft" type="button">清理索引</button>';
      const name=folder.root.split(/[\\/]/).filter(Boolean).pop() || folder.root;
      row.querySelector('strong').textContent=name;
      if(folder.current || folder.scanning) {
        const badge=document.createElement('small');
        badge.textContent=folder.scanning?'扫描中':'当前图库';
        row.querySelector('strong').after(badge);
      }
      row.querySelector('p').textContent=folder.root;
      const size=row.querySelector('.index-size');
      size.textContent='约 '+formatBytes(folder.bytes);
      if(Number.isFinite(folder.total)) size.title=folder.total.toLocaleString()+' 个项目';
      const button=row.querySelector('button');
      button.disabled=folder.scanning;
      button.setAttribute('aria-label','清理索引 '+folder.root);
      if(folder.scanning) button.title='扫描结束后请刷新';
      button.onclick=()=>confirm('清理此文件夹的索引？',
        folder.root+'\n\n仅删除索引，保留原始文件、收藏和媒体缓存。'+
        (folder.current?'本次仍可浏览，重新打开或刷新图库时会重新扫描。':'下次打开此文件夹时会重新扫描。'),
        '清理索引',()=>refreshIndexes(folder));
      return row;
    }));
  }
  async function refreshIndexes(folder) {
    if(indexesBusy) return;
    indexesBusy=true;
    $('indexList').inert=true;
    paint();
    indexNotice(folder?'正在清理索引…':'正在读取索引…');
    let message='',error=false;
    try {
      if(folder) {
        const {root,token}=folder;
        const response=await fetch('/api/indexes/clear',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({root,token})});
        const result=await response.json();
        if(!response.ok) throw new Error(result.error || '清理索引失败');
        message=result.compacted?'已清理此文件夹的索引。':'已清理索引。数据库暂时无法压缩，空闲空间可供后续索引使用。';
      }
    } catch(e) { message=e.message;error=true; }
    try {
      const response=await fetch('/api/indexes',{cache:'no-store'});
      if(!response.ok) throw new Error();
      const data=await response.json();
      renderIndexes(data);
      indexNotice(message || (data.folders.length?'':'暂无文件夹索引。'),error);
    } catch {
      $('indexUsage').textContent='';
      $('indexList').replaceChildren();
      indexNotice(message+'无法读取索引，请刷新重试。',true);
    } finally {
      $('indexList').inert=false;
      indexesBusy=false;
      paint();
    }
  }
  async function refresh(kind,limit) {
    if(busy)return;
    if(!kind && !limit) refreshIndexes();
    busy=true;paint();
    notice(kind?'正在清理…':'正在读取…');
    try {
      const method=limit?'PUT':kind && kind!=='web'?'POST':'GET';
      const url='/api/cache'+(method==='PUT'?'/limit':method==='POST'?'/clear':'');
      const result=await fetch(url,{method,cache:'no-store',headers:{'Content-Type':'application/json'},
        body:method==='GET'?undefined:JSON.stringify(limit?{limit}:{kind})});
      if(!result.ok)throw new Error('无法更新媒体缓存');
      info=await result.json();
      paint();
      const browser=await browserCache(kind==='web'||kind==='all');
      web=browser.bytes;
      if(browser.skipped||info.skipped)notice('部分缓存正在使用或无法访问，稍后再试。',true);
      else notice(kind?'已清理':limit?'已保存':'');
    }catch(e){notice(e.message,true);}
    finally{busy=false;paint();}
  }
  function confirm(title,hint,label,action) {
    $('cleanLabel').textContent=title;
    $('cleanHint').textContent=hint;
    $('doClean').textContent=label;
    confirmAction=action;
    $('confirmClean').returnValue='';
    $('confirmClean').showModal();
  }
  $('confirmClean').onclose=()=>{
    if($('confirmClean').returnValue==='yes') confirmAction();
    confirmAction=null;
  };
  $('refreshUsage').onclick=()=>refresh();
  $('quota').onchange=()=>{
    const limit=+$('quota').value;
    $('quota').value=info.limit;
    if(limit*1048576<info.bytes)confirm('降低缓存上限？','将移除较久未使用的缓存，保留原始文件。','继续',()=>refresh(null,limit));
    else refresh(null,limit);
  };
  for(const button of buttons)button.onclick=()=>{
    const kind=button.dataset.clear;
    confirm('清理'+names[kind]+'？','文件夹索引、原始照片、视频、收藏和设置都会保留。','清理',()=>refresh(kind));
  };
})();

