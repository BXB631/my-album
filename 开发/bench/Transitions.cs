using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;

partial class Viewer {
    int emptyFrames,samples;
    void SampleFrame(object sender, EventArgs args){
        if(OnHome)return;
        samples++;
        if((photo.Source==null || photo.Visibility!=Visibility.Visible || photo.Opacity==0) &&
           heldSurface==null && heldVideo==null && (surface==null || !surface.IsVisible) &&
           (video==null || !video.IsVisible || video.Opacity==0)){
            if(emptyFrames++<5)LogPref("gap "+samples+" index "+index+" "+info.Text);
        }
    }
    async Task WaitView(Func<bool> ready,string label) {
        var t=Stopwatch.StartNew();
        while(!ready()){
            if(t.ElapsedMilliseconds>14000)throw new Exception(label+" "+index+" "+info.Text+" "+rendererError);
            await Task.Delay(12);
        }
    }
    async Task EnterSample(int pos) {
        if(!OnHome)BackToHome();
        await Task.Delay(80);
        string id=await home.ExecuteScriptAsync("window.probeId=null;fetch('/api/library/items?offset="+pos+"&limit=1').then(r=>r.json()).then(p=>window.probeId=p.items[0].id);null");
        await WaitJs("!!window.probeId");
        id=(await home.ExecuteScriptAsync("probeId")).Trim('"');
        OpenFromHome("view:all:"+id);
        await WaitView(()=>!OnHome && page!=null && index==pos,"open");
        if(ItemCount!=2336 || files.Length!=96)throw new Exception("page size");
    }
    async Task Settled(int pos){
        await WaitView(()=>index==pos && displayed==FileAt(index) && (IsVideo(displayed)?opened:!showingSmall && photo.Source!=null),"settle "+pos);
        if(heldSurface!=null || heldVideo!=null)throw new Exception("leaked previous frame");
        var b=photo.Source as BitmapSource;
        LogPref(index+" "+Path.GetFileName(displayed)+" "+(b==null?info.Text:b.PixelWidth+"x"+b.PixelHeight)+" page "+page.start);
    }
    async Task CheckTransitions(){
        muted=true;
        await EnterSample(619);
        await Settled(619);
        CompositionTarget.Rendering+=SampleFrame;
        try{
            await Task.Delay(265);
            bool cold=Environment.GetEnvironmentVariable("LUMERA_FORCE_MISS")=="1";
            if(cold)foreach(var e in recent.Where(e=>e.position==620).ToArray())Evict(e);
            LogPref("forced miss "+cold);
            var t=Stopwatch.StartNew();
            Load(1);
            await WaitView(()=>displayed==FileAt(620),"24mp");
            LogPref("24mp first "+t.ElapsedMilliseconds+"ms small="+showingSmall);
            await Settled(620);
            var b=(BitmapSource)photo.Source;
            if(b.PixelWidth!=4284 || b.PixelHeight!=5712)throw new Exception("resolution");
            LogPref("24mp full "+t.ElapsedMilliseconds+"ms");
            await WaitView(()=>movie!=null,"live");
            ToggleLive();
            await WaitView(()=>photo.Opacity==0,"live playback");
            Load(1);await Settled(621);
            await EnterSample(80);await Settled(80);
            Load(-1);await Settled(79);
            await Task.Delay(300);
            Load(1);await Settled(80);
            Load(1);await Settled(81);
            Load(1);await Settled(82);
            for(int i=0;i<53;i++){Load(1);await Task.Delay(24);}
            await Settled(135);
            for(int i=0;i<50;i++){Load(-1);await Task.Delay(24);}
            await Settled(85);
            if(!displayed.EndsWith("5115.HEIC"))throw new Exception("stale page");
            await EnterSample(2059);await Settled(2059);
            Load(1);await Settled(2060);
            await Task.Delay(300);
            Load(1);await Settled(2061);
            Load(-1);Load(-1);await Settled(2059);
            LogPref("sampled "+samples+" empty "+emptyFrames);
            if(emptyFrames!=0)throw new Exception("gap");
            BackToHome();
            await Js("[stream.getState().loaded.size,stream.getState().total]");
            LogPref("transitions done");
        }finally{CompositionTarget.Rendering-=SampleFrame;}
    }
}
