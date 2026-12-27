window.lumeraTheme = (() => {
  const root = document.documentElement;
  const defaults = { mode:'dark', hue:35, sat:36, lum:65, shade:7, tint:false };
  let look = {...defaults};
  try { Object.assign(look, JSON.parse(localStorage.getItem('lumera.look'))); } catch {}
  const system = matchMedia('(prefers-color-scheme: light)');
  const asHex = rgb => '#' + rgb.map(n=>Math.round(n).toString(16).padStart(2,'0')).join('');
  const tintRgb = (a,b,t) => a.map((v,i)=> v*(1-t)+b[i]*t);
  function rgb(h,s,l) {
    l /= 100;
    const a = s/100*Math.min(l,1-l);
    return [0,8,4].map(n=>{
      const k=(n+h/30)%12;
      return 255*(l-a*Math.max(-1,Math.min(k-3,9-k,1)));
    });
  }
  const luminance = c => c.reduce((v,n,i) => {
    const x=n/255;
    return v+[0.2126,0.7152,0.0722][i]*(x<=0.04045?x/12.92:((x+0.055)/1.055)**2.4);
  },0);
  function paint() {
    const light = look.mode==='light' || (look.mode==='auto' && system.matches);
    const raw = rgb(look.hue,look.sat,look.lum);
    const bg = light ? 250 : Math.round(look.shade*2.55);
    const gray = (d,l) => {
      const n = light ? l : bg+d;
      return tintRgb([n,n,n],raw,look.tint ? .045 : 0);
    };
    let accent = raw;
    const ref = luminance(gray(10,237)) + .05;
    for (let i=0; i<26; i++) {
      const a = luminance(accent)+.05;
      if ((light ? ref/a : a/ref) >= 5) break;
      accent=tintRgb(accent,light?[0,0,0]:[255,255,255],.08);
    }
    const palette = {
      background:asHex(gray(0,250)), rail:asHex(gray(10,237)), raised:asHex(gray(20,255)),
      field:asHex(gray(16,228)), active:asHex(gray(47,255)), line:asHex(gray(30,218)),
      text:light?'#202023':'#f2f2f2', muted:light?'#616168':'#adadb1',
      ink:light?'#313136':'#dbdbdd', icon:light?'#525257':'#bcbcc0',
      label:light?'#65656a':'#a1a1a5', accent:asHex(accent), swatch:asHex(raw),
      hover:light?'#0000000a':'#ffffff0b'
    };
    root.classList.toggle('light',light);
    root.style.colorScheme = light ? 'light' : 'dark';
    for (const [name,value] of Object.entries(palette)) root.style.setProperty('--'+name,value);
    return {palette,light};
  }
  paint();
  if (location.pathname === '/map.html') system.addEventListener('change',paint);
  return {defaults,look,system,paint,asHex,rgb};
})();
