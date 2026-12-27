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
          [liveCard.dataset.filename,canHoverPreview()]");
        for(int i=0;i<2;i++){
            await Js("enter()");
            await WaitJs("liveCard.classList.contains('is-live-playing')");
            await Js(@"['hover',liveCard.querySelector('video').videoWidth,liveCard.querySelector('video').videoHeight]");
            await Js("leave()");
            await Task.Delay(150);
        }
        LogPref("scroll done");
    }
    async Task CheckScanBar(){
        await WaitJs("!!streamState");
        await Js("[streamState.phase,scanText.textContent,scanCount.textContent]");
        if(await home.ExecuteScriptAsync("streamState.scanning")=="true"){
            await WaitJs("!scanBar.hidden && scanFill.max>1");
            await Js("scanCancelButton.click()");
            await WaitJs("streamState.phase==='canceled' || streamState.phase==='ready'");
            if(await home.ExecuteScriptAsync("streamState.phase==='canceled'")=="true"){
                LogPref("PASS scan canceled");
                await Js("scanCancelButton.click()");
                await WaitJs("streamState.phase!=='canceled'");
                LogPref("PASS scan restarted");
            }
            for(int i=0;i<120 && await home.ExecuteScriptAsync("streamState.scanning")=="true";i++)
                await Task.Delay(1000);
        }
        await WaitJs("streamState?.phase === 'ready'");
        await Js(@"window.scanSample = {...streamState, phase:'scanning', scanning:true,
            source:{...streamState.source,name:'旅行照片与视频'.repeat(12)}, discovered:0, filled:0};
            window.beforeScan = streamState;
            applyStreamState(scanSample);");
        await WaitJs("!scanBar.hidden && scanFill.matches(':indeterminate') && !summary.offsetWidth");
        await Js("Object.assign(scanSample,{discovered:123456,filled:101234});applyStreamState(scanSample)");
        foreach(int width in new[]{1060,680}){
            Width=width;
            await Task.Delay(350);
            await WaitJs(@"scanFill.value===101234 && scanFill.max===123456 &&
                scanBar.scrollWidth<=scanBar.clientWidth && scanCancelButton.offsetWidth>0 &&
                document.querySelector('.zoom').getBoundingClientRect().right<=innerWidth");
            LogPref("PASS scan layout "+width);
        }
        await Js("applyStreamState({...scanSample,scanning:false,phase:'canceled'})");
        await WaitJs("scanBar.dataset.mode==='resume' && !scanCancelButton.disabled && gallery.getAttribute('aria-busy')==='false'");
        await Js("applyStreamState(beforeScan)");
        await WaitJs("scanBar.hidden && summary.offsetWidth>0");
        LogPref("PASS scan states");
    }
    async Task CheckTheme(){
        await WaitJs("!!document.querySelector('.is-loaded')");
        await Js(@"document.querySelector('.prefs').click();
            document.querySelector('[data-page=appearance]').click();
            document.querySelector('[data-theme=dark]').click()");
        await WaitJs("!preferences.hidden && document.documentElement.style.colorScheme==='dark'");
        await Js(@"document.querySelector('[data-theme=light]').click();backLibrary.click();
            window.sampleCard=buildErrorCard();document.querySelector('.timeline').prepend(sampleCard)");
        await WaitJs(@"document.documentElement.style.colorScheme==='light' &&
            getComputedStyle(sampleCard.querySelector('button')).borderRadius==='6px'");
        await Js(@"sampleCard.remove();viewer.classList.add('is-open');detailsPanel.hidden=false");
        await WaitJs(@"getComputedStyle(detailsPanel).borderRadius==='8px' &&
            getComputedStyle(detailsPanel).backgroundColor===getComputedStyle(document.querySelector('.toast')).backgroundColor");
        LogPref("PASS library themes and preview");
        Width=680;Height=430;
        var core=home.CoreWebView2;
        await core.CallDevToolsProtocolMethodAsync("Network.enable","{}");
        await core.CallDevToolsProtocolMethodAsync("Network.setBlockedURLs","{\"urls\":[\"*autonavi.com*\"]}");
        await Js("location.href='/map.html'");
        await WaitJs("typeof photoMap==='object' && document.documentElement.style.colorScheme==='light'");
        await Js(@"renderMap([]);");
        await WaitJs("mapEmpty.offsetWidth>0 && mapEmpty.scrollWidth<=mapEmpty.clientWidth");
        await Js(@"mapEmpty.hidden=true;selectPhoto({name:'sample'.repeat(50),id:'sample',latitude:0,longitude:0,thumbUrl:'/assets/icon.png'})");
        await WaitJs("mapPreview.offsetWidth>0 && mapPreview.scrollWidth<=mapPreview.clientWidth && mapPreviewOpen.offsetWidth>0");
        await Js("mapPreviewClose.click();document.querySelector('.map-topbar a').click()");
        await WaitJs("!!document.querySelector('.prefs') && document.documentElement.style.colorScheme==='light'");
        await Js("resetLook.click()");
        LogPref("PASS map and gallery return");
    }
    async Task CheckIndexes(){
        await WaitJs("!!document.querySelector('.is-loaded')");
        await Js("document.querySelector('.prefs').click();document.querySelector('[data-page=storage]').click()");
        await WaitJs("!!document.querySelector('.index-entry small') && !indexList.inert");
        await Js("indexList.scrollIntoView();[indexUsage.textContent,document.querySelector('.index-size').textContent]");
        Width=680;Height=480;
        await Task.Delay(400);
        await WaitJs("indexList.clientWidth>0 && indexList.scrollWidth<=indexList.clientWidth");
        await Js("document.querySelector('.index-entry button').click()");
        await WaitJs("confirmClean.open && cleanHint.textContent.includes(document.querySelector('.index-entry p').textContent)");
        await Js("confirmClean.querySelector('[value=cancel]').click()");
        await WaitJs("!confirmClean.open && !refreshUsage.disabled");
        await Js("refreshUsage.click()");
        await WaitJs("!refreshUsage.disabled && !!document.querySelector('.index-entry')");
        LogPref("PASS index list, compact layout, cancel and refresh");
    }
    async void CheckSettings(){
        File.WriteAllText("bench/settings.log","start\n");
        try{
            Width=1060;Height=740;
            var actionSample=Environment.GetEnvironmentVariable("LUMERA_ACTION_SAMPLE");
            if(!String.IsNullOrEmpty(actionSample)){
                await WaitJs("!!document.querySelector('.media-card.is-loaded')");
                if(!Supported(actionSample) || !File.Exists(actionSample))throw new Exception("sample missing");
                displayed=actionSample;
                home.Visibility=System.Windows.Visibility.Collapsed;
                viewerPanel.Visibility=System.Windows.Visibility.Visible;
                await Task.Delay(500);
                var stack=(System.Windows.Controls.StackPanel)((System.Windows.Controls.Border)more.Child).Child;
                foreach(var child in stack.Children){
                    var b=child as System.Windows.Controls.Button;
                    if(b==null || !b.Content.ToString().Contains("打开"))continue;
                    CheckEdges(new System.Windows.Point(440,20));
                    await Task.Delay(250);
                    more.IsOpen=true;
                    await Task.Delay(250);
                    LogPref("click "+b.Content);
                    b.RaiseEvent(new System.Windows.RoutedEventArgs(System.Windows.Controls.Button.ClickEvent));
                    await Task.Delay(1500);
                    LogPref("result "+info.Text);
                }
                return;
            }
            if(Environment.GetEnvironmentVariable("LUMERA_SHELL_TEST")=="1"){
                var sample=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"Web","Wallpaper","Spotlight","img14.jpg");
                var folder=Path.GetFullPath("bench/settings-sandbox/shell-check");
                Directory.CreateDirectory(folder);
                foreach(var action in new[]{"reveal","system","photos"}){
                    if(action!="reveal" && Environment.GetEnvironmentVariable("LUMERA_REVEAL_ONLY")=="1")continue;
                    var testFile=Path.Combine(folder,"样片 3.0, "+action+".jpg");
                    if(!File.Exists(testFile))File.Copy(sample,testFile);
                    try{await LaunchFile(testFile,action);LogPref("launch requested "+action);}
                    catch(Exception e){LogPref(action+" "+e);}
                    await Task.Delay(1200);
                }
                return;
            }
            if(Environment.GetEnvironmentVariable("LUMERA_FILE_MENU")=="1"){await CheckFileMenus();return;}
            if(Environment.GetEnvironmentVariable("LUMERA_INDEXES")=="1"){await CheckIndexes();return;}
            if(Environment.GetEnvironmentVariable("LUMERA_THEME")=="1"){await CheckTheme();return;}
            if(Environment.GetEnvironmentVariable("LUMERA_SCAN")=="1"){await CheckScanBar();return;}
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
            await WaitJs("!![...document.querySelectorAll('.is-loaded')].find(c=>c.dataset.filename.endsWith('.HEIC'))");
            string select=@"[...document.querySelectorAll('.is-loaded')].find(c=>c.dataset.filename.endsWith('.HEIC')).click()";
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
