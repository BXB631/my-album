using System;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Media.Imaging;
partial class Viewer {
    async void CheckLoading(){
        string log="bench/loading.log";
        File.WriteAllText(log,"start\n");
        Action<string> note=x=>File.AppendAllText(log,x+"\n");
        try{
            for(int i=0;i<100;i++){
                await Task.Delay(200);
                if(home!=null && home.CoreWebView2!=null && await home.ExecuteScriptAsync("document.querySelectorAll('.is-loaded').length>5")=="true")break;
            }
            note(await home.ExecuteScriptAsync("summary.textContent"));
            await home.ExecuteScriptAsync(@"window.samples=[]; let ticks=0; const h=setInterval(()=>{
                scrollBy(0,105);
                const cards=[...document.querySelectorAll('.media-card')].filter(c=>{const r=c.getBoundingClientRect();return r.bottom>70&&r.top<innerHeight-45});
                samples.push([cards.length,cards.filter(c=>c.querySelector('img')?.naturalWidth).length]);
                if(++ticks>=42)clearInterval(h)
            },32)");
            await Task.Delay(2100);
            note(await home.ExecuteScriptAsync("samples"));
            note(await home.ExecuteScriptAsync(@"(()=>{const card=[...document.querySelectorAll('.is-image.is-loaded')].find(c=>c.dataset.filename.endsWith('.HEIC'));if(!card)return 'missing';const img=card.querySelector('img');img.dispatchEvent(new Event('error'));img.dispatchEvent(new Event('load'));return [card.dataset.filename,card.className,getComputedStyle(img).display]})()"));
            await home.ExecuteScriptAsync("[...document.querySelectorAll('.is-image.is-loaded')].find(c=>c.dataset.filename.endsWith('.HEIC')).click()");
            bool saw=false;
            for(int i=0;i<500;i++){
                await Task.Delay(20);
                if(OnHome || photo.Source==null)continue;
                var src=(BitmapSource)photo.Source;
                if(showingSmall){if(!saw)note("preview "+src.PixelWidth+" "+displayed);saw=true;}
                else {note("original "+src.PixelWidth+"x"+src.PixelHeight+" "+displayed);break;}
            }
            if(!saw || showingSmall || OnHome)throw new Exception("handoff");
            BackToHome();await Task.Delay(200);
            note(await home.ExecuteScriptAsync("scrollTo(0,0);'back'"));
            await Task.Delay(500);
            note(await home.ExecuteScriptAsync("[document.querySelectorAll('.is-loaded').length,document.querySelectorAll('.has-error').length]"));
            note("done");
        }catch(Exception e){note(e.ToString());}finally{Close();}
    }
}
