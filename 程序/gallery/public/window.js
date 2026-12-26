(() => {
  if (!window.chrome?.webview || !window.lumeraFrame) return;
  const root = document.documentElement;
  root.classList.add('desktop');
  const bar = document.createElement('div');
  bar.className = 'window-buttons';
  function add(action, name, path) {
    const button = document.createElement('button');
    button.type = 'button';
    button.title = name;
    button.setAttribute('aria-label', name);
    button.innerHTML = '<svg viewBox="0 0 16 16"><path d="' + path + '"/></svg>';
    button.onclick = () => window.chrome.webview.postMessage('window:' + action);
    bar.append(button);
    return button;
  }
  add('min', '最小化','M2 8.5h12');
  const max = add('max', '最大化','');
  add('close', '关闭窗口','M2.5 2.5l11 11m0-11-11 11');
  function state(value) {
    max.title = value ? '还原' : '最大化';
    max.setAttribute('aria-label',max.title);
    max.querySelector('path').setAttribute('d',value ?
      'M2.5 5.5h8v8h-8zM5.5 5.5v-3h8v8h-3' : 'M2.5 2.5h11v11h-11z');
  }
  document.body.append(bar);
  if (window.lumeraFrame === 2) {
    const caption = target => target.closest('.tools,.signature,.settings-title,.map-topbar,.viewer-topbar,.window-buttons')
      && !target.closest('button,a,input,label,select,textarea,[role="button"]');
    let start;
    document.addEventListener('pointerdown', e => {
      if (e.button !== 0 || !e.isPrimary || !caption(e.target)) return;
      start = { id: e.pointerId, x: e.clientX, y: e.clientY };
      e.target.setPointerCapture(e.pointerId);
    });
    document.addEventListener('pointermove', e => {
      if (start?.id !== e.pointerId || !(e.buttons & 1)) return;
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < 3) return;
      start = null;
      e.target.releasePointerCapture(e.pointerId);
      window.chrome.webview.postMessage('window:drag');
    });
    document.addEventListener('lostpointercapture', e => {
      if (start?.id === e.pointerId) start = null;
    });
    document.addEventListener('dblclick', e => {
      if (e.button === 0 && caption(e.target)) window.chrome.webview.postMessage('window:max');
    });
  }
  window.chrome.webview.addEventListener('message', e => {
    if (e.data === 'maximized' || e.data === 'normal') state(e.data === 'maximized');
  });
  // Let dialogs and the compatible viewer consume Escape first.
  window.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === 'F11') {
      e.preventDefault();
      if (!e.repeat) window.chrome.webview.postMessage('window:fullscreen');
    } else if (e.key === 'Escape' && !e.repeat && !document.querySelector('dialog[open]')) {
      window.chrome.webview.postMessage('window:exit-fullscreen');
    }
  });
  state(false);
  window.chrome.webview.postMessage('window:state');
})();
