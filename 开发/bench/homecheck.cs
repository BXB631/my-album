using System;
using System.IO;
using System.Threading.Tasks;
using System.Windows;
partial class Viewer{
    void Note(string s){File.AppendAllText(@"bench\homepage.log",s+Environment.NewLine);}
    async Task Capture(string name){
        await Task.Delay(2400);
        using(var file=File.Create(@"bench\"+name+".png"))
            await home.CoreWebView2.CapturePreviewAsync(Microsoft.Web.WebView2.Core.CoreWebView2CapturePreviewImageFormat.Png,file);
        Note(await home.ExecuteScriptAsync("[document.body.innerText.slice(0,180),stream.getState().mode,innerWidth,innerHeight,scrollY,document.querySelectorAll('.is-loaded').length,document.querySelectorAll('.has-error,.poster-error').length]"));
    }
    async void CheckHome(){
        File.WriteAllText(@"bench\homepage.log","start\n");
        try{
            for(int i=0;i<30;i++){
                await Task.Delay(400);
                if(home==null || home.CoreWebView2==null)continue;
                if(i==6)Note(await home.ExecuteScriptAsync("document.body.innerText.slice(0,130)"));
                if(await home.ExecuteScriptAsync("document.querySelector('#gallery')?.dataset.state==='ready'")=="true")break;
            }
            Note(await home.ExecuteScriptAsync("[document.title,summary.textContent,document.querySelectorAll('.media-card').length,canHoverPreview(),document.body.scrollHeight]"));
            await Capture("square");
            await home.ExecuteScriptAsync("document.querySelector('#justified').click()");
            await Capture("natural");
            await home.ExecuteScriptAsync("document.querySelector('[data-kind=video]').click()");
            await Task.Delay(1600);
            Note(await home.ExecuteScriptAsync("[summary.textContent,document.querySelectorAll('.has-poster').length,document.querySelectorAll('.poster-error').length]"));
            await home.ExecuteScriptAsync("browse('live');controls.search.value='6469';updateView()");
            await Task.Delay(600);
            Note(await home.ExecuteScriptAsync("[summary.textContent,document.querySelector('.media-card')?.dataset.filename]"));
            await home.ExecuteScriptAsync("document.querySelector('.media-card')?.click()");
            for(int i=0;i<32 && (OnHome || displayed==null);i++)await Task.Delay(250);
            Note("filtered "+Title+" count "+files.Length);
            if(!OnHome)BackToHome();
            await home.ExecuteScriptAsync("browse('all');document.querySelector('#square').click()");
            await Task.Delay(650);
            await home.ExecuteScriptAsync("window.scrollTo(0,document.body.scrollHeight*0.45)");
            await Task.Delay(400);
            Note(await home.ExecuteScriptAsync(@"window.topCard=()=>[...document.querySelectorAll('.media-card')].find(c=>c.getBoundingClientRect().bottom>70)?.dataset.streamIndex;
              [topCard(),scrollY]"));
            await home.ExecuteScriptAsync("document.querySelector('#justified').click();document.querySelector('#fold').click()");
            await Task.Delay(750);
            Note(await home.ExecuteScriptAsync("[topCard(),scrollY,document.querySelectorAll('.justified').length]"));
            await home.ExecuteScriptAsync("document.querySelector('#square').click();document.querySelector('#fold').click()");
            await Task.Delay(700);
            await home.ExecuteScriptAsync("window.scrollTo(0,document.body.scrollHeight*0.55)");
            for(int i=0;i<25;i++){
                await Task.Delay(350);
                if(i==6)Note(await home.ExecuteScriptAsync("document.body.innerText.slice(0,130)"));
                if(await home.ExecuteScriptAsync("document.querySelectorAll('.media-card.is-live').length>=2")=="true")break;
            }
            Note(await home.ExecuteScriptAsync("[scrollY,document.querySelectorAll('.media-card.is-live').length,document.querySelectorAll('.media-card.is-loaded').length]"));
            Note(await home.ExecuteScriptAsync(@"window.ca=Array.from(document.querySelectorAll('.media-card.is-live')).filter(c=>c.getBoundingClientRect().top>60&&c.getBoundingClientRect().bottom<innerHeight);
                window.enter=c=>c.dispatchEvent(new PointerEvent('pointerenter',{pointerType:'mouse'}));
                window.leave=c=>c.dispatchEvent(new PointerEvent('pointerleave',{pointerType:'mouse'}));
                window.stats=()=>{let v=document.querySelector('.card-live-video');return [document.querySelectorAll('.card-live-video').length,v?.muted,v?.currentTime,v?.readyState,!!document.querySelector('.is-live-playing')]};
                enter(ca[0]);leave(ca[0]);enter(ca[1]);[ca.length,ca[1].dataset.filename]"));
            for(int i=0;i<16;i++){
                await Task.Delay(380);
                var r=await home.ExecuteScriptAsync("stats()");Note(r);
                if(r.EndsWith("true]")){await Task.Delay(520);Note(await home.ExecuteScriptAsync("stats()"));break;}
            }
            Note(await home.ExecuteScriptAsync("leave(ca[1]);[stats(),ca[1].className]"));
            await home.ExecuteScriptAsync("ca[1].click()");
            for(int i=0;i<35 && (OnHome || displayed==null);i++)await Task.Delay(250);
            Note("opened "+Title+" count "+files.Length+" badge "+live.Visibility+" keyboard "+viewerPanel.IsKeyboardFocusWithin);
            if(!OnHome)BackToHome();
            await Task.Delay(800);
            Note(await home.ExecuteScriptAsync("[scrollY,stats(),document.querySelectorAll('.media-card.has-error').length]"));
        }catch(Exception e){Note(e.ToString());}
        finally{Note("done");Close();}
    }
}
