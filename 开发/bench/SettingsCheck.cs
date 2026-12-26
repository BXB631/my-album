using System;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Media.Imaging;
using Microsoft.Web.WebView2.Core;

partial class Viewer {
    void LogPref(string value){File.AppendAllText("bench/settings.log",value+Environment.NewLine);}
    async Task Js(string command){LogPref(await home.ExecuteScriptAsync(command));}
    async Task WaitJs(string expression){
        for(int i=0;i<120;i++){
            await Task.Delay(100);
            if(home!=null && home.CoreWebView2!=null && await home.ExecuteScriptAsync(expression)=="true")return;
        }
        throw new Exception(expression);
    }
    async Task Snapshot(string name){
        await Task.Delay(350);
        using(var file=File.Create("bench/prefs-"+name+".png"))
            await home.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,file);
    }
    async Task CheckCacheScroll(){
        await Js(@"window.visibleNow=()=>[...document.querySelectorAll('.media-card')].filter(c=>{
          const r=c.getBoundingClientRect();return r.bottom>70&&r.top<innerHeight-45
        }); window.filled=()=>visibleNow().filter(c=>c.querySelector('img')?.naturalWidth &&
          (c.classList.contains('is-loaded')||c.classList.contains('has-poster'))).length;
        window.screenReady=()=>visibleNow().length>0 && visibleNow().length===filled();
        summary.textContent");
        await WaitJs("screenReady()");
        await Js(@"window.jump=()=>{let n=0;window.finished=false;
          const tick=setInterval(()=>{scrollBy(0,145);if(++n===36){clearInterval(tick);window.finished=true}},32)
        }; jump()");
        await WaitJs("window.finished===true");
        await WaitJs("screenReady()");
        await Js(@"['settled',scrollY,filled(),visibleNow().length,document.querySelectorAll('.has-error,.poster-error').length]");
        await Js("scrollTo(0,0)");
        await Task.Delay(180);
        await WaitJs("screenReady()");
        await Js(@"['return',scrollY,filled(),visibleNow().length,document.querySelectorAll('.has-error,.poster-error').length]");
        await Js("document.querySelector('[data-kind=live]').click()");
        await WaitJs("!!document.querySelector('.is-live.is-loaded')");
        await Js(@"window.liveCard=document.querySelector('.is-live.is-loaded');
          window.enter=()=>liveCard.dispatchEvent(new PointerEvent('pointerenter',{pointerType:'mouse'}));
          window.leave=()=>liveCard.dispatchEvent(new PointerEvent('pointerleave',{pointerType:'mouse'}));
          [liveCard.title,canHoverPreview()]");
        for(int i=0;i<2;i++){
            await Js("enter()");
            await WaitJs("liveCard.classList.contains('is-live-playing')");
            await Js(@"['hover',liveCard.querySelector('video').videoWidth,liveCard.querySelector('video').videoHeight]");
            await Js("leave()");
            await Task.Delay(150);
        }
        LogPref("scroll done");
    }
    async void CheckSettings(){
        File.WriteAllText("bench/settings.log","start\n");
        try{
            Width=1060;Height=740;
            await WaitJs("document.querySelectorAll('.is-loaded').length>=8");
            if(Environment.GetEnvironmentVariable("LUMERA_WINDOW")=="1"){await CheckWindow();return;}
            if(Environment.GetEnvironmentVariable("LUMERA_VIEWER")=="1"){await CheckInteraction();return;}
            if(Environment.GetEnvironmentVariable("LUMERA_TRANSITIONS")=="1"){await CheckTransitions();return;}
            if(Environment.GetEnvironmentVariable("LUMERA_ROWS")=="1"){
                await Js(File.ReadAllText("bench/rows-check.js"));
                for(int i=0;i<360;i++){
                    await Task.Delay(100);
                    if(await home.ExecuteScriptAsync("window.rowsDone===true")=="true")break;
                }
                await Js("window.rowsResult");
                await WaitJs("window.rowsDone===true && !window.rowsResult.error");
                LogPref("rows done");return;
            }
            if(Environment.GetEnvironmentVariable("LUMERA_CHECK_SCROLL")=="1"){await CheckCacheScroll();return;}
            await Js(@"document.querySelector('.prefs').click();document.querySelector('[data-page=appearance]').click();resetLook.click();[summary.textContent,preferences.hidden]");
            await Snapshot("appearance");
            await Js(@"document.querySelector('[data-theme=light]').click();presets.children[1].click();tint.click();custom.open=true;getComputedStyle(document.body).backgroundColor");
            await Snapshot("light");
            await Js("resetLook.click();document.querySelector('[data-page=storage]').click()");
            await WaitJs("!quota.disabled && !refreshUsage.disabled");
            await Js("[usage.innerText,webSize.innerText,quota.value,storageNotice.innerText]");
            await Snapshot("storage");
            await Js("quota.value='512';quota.dispatchEvent(new Event('change'))");
            await WaitJs("quota.value==='512'&&!quota.disabled");
            await Js("document.querySelector('[data-clear=thumbnails]').click();doClean.click()");
            await WaitJs("!refreshUsage.disabled&&thumbnailsSize.innerText==='0 B'");
            await Js("document.querySelector('[data-page=library]').click();sourcePath.textContent");
            await Snapshot("library");
            Width=700;Height=520;
            await Js("document.querySelector('[data-page=storage]').click()");
            await WaitJs("!refreshUsage.disabled");
            await Snapshot("compact");
            await Js("document.querySelector('[data-clear=web]').click();if(confirmClean.open)doClean.click()");
            await Task.Delay(1100);
            await WaitJs("!refreshUsage.disabled");
            await Js("[webSize.innerText,storageNotice.innerText,localStorage.getItem('lumera.look')]");
            Width=1060;Height=740;
            await Js("backLibrary.click()");
            await WaitJs("!![...document.querySelectorAll('.is-loaded')].find(c=>c.title.endsWith('.HEIC'))");
            string select=@"[...document.querySelectorAll('.is-loaded')].find(c=>c.title.endsWith('.HEIC')).click()";
            await Js(select);
            for(int i=0;i<180 && (OnHome||showingSmall||photo.Source==null);i++)await Task.Delay(50);
            var src=photo.Source as BitmapSource;
            if(src==null || showingSmall || OnHome)throw new Exception("photo open");
            LogPref(displayed+" "+src.PixelWidth+"x"+src.PixelHeight);
            BackToHome();await Task.Delay(200);
            await Js(select);
            for(int i=0;i<50 && OnHome;i++)await Task.Delay(50);
            if(OnHome || photo.Source!=src)throw new Exception("reopen");
            LogPref("same bitmap");BackToHome();
            LogPref("done");
        }catch(Exception e){LogPref(e.ToString());}
        finally{Close();}
    }
}
