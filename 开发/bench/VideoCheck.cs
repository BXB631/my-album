using System;
using System.IO;
using System.Diagnostics;
using System.Threading.Tasks;
using System.Windows;

partial class Viewer {
    void VideoNote(string msg){File.AppendAllText("bench/video-check.log",msg+Environment.NewLine);}
    async Task WaitUntil(Func<bool> condition,int ms) {
        var t=Stopwatch.StartNew();
        while(!condition() && t.ElapsedMilliseconds<ms)await Task.Delay(30);
    }
    string ReadSurface() {
        if(surface==null)return "fallback "+rendererError+" "+info.Text;
        string s="";
        foreach(string key in new[]{"current-vo","hwdec-current","video-params/primaries","video-params/gamma","video-params/colormatrix","video-params/colorlevels","video-out-params/primaries","time-pos","duration","frame-drop-count","pause","eof-reached"})s+=" "+key+"="+surface.Get(key);
        return s;
    }
    async void TestColor(){
        File.WriteAllText("bench/video-check.log","start\n");
        try{
            var dir=Path.GetFullPath(@"..\..\我的相册\testmedia\202607");
            volume.Value=0;
            foreach(var name in new[]{"7199.MOV","7459.MOV","7007.MP4","6248.HEIC","6469.HEIC"}){
                var path=Directory.GetFiles(dir,"*"+name)[0];
                var t=Stopwatch.StartNew();
                OpenPath(path);
                if(IsVideo(path)){
                    await WaitUntil(()=>videoPath==path && (opened || rendererError!=null),10000);
                    VideoNote(name+" "+t.ElapsedMilliseconds+" "+ReadSurface());
                    if(surface!=null && opened){
                        ToggleVideo();surface.Seek(0);
                        await Task.Delay(450);
                        surface.Command("screenshot-to-file",Path.GetFullPath("bench/mpv-"+name+".png"),"window");
                        await Task.Delay(260);
                        VideoNote("seek "+ReadSurface());
                        seek.Value=seek.Maximum/2;
                        ToggleVideo();await Task.Delay(600);
                        VideoNote("resumed "+ReadSurface());
                        FullScreen();await Task.Delay(180);FullScreen();
                    }
                }else{
                    await WaitUntil(()=>displayed==path && movie!=null,15000);
                    if(displayed!=path || movie==null)throw new Exception("Live photo timed out");
                    VideoNote("still "+t.ElapsedMilliseconds);
                    t.Restart();
                    ToggleLive();
                    await WaitUntil(()=>photo.Opacity==0 || rendererError!=null,5200);
                    if(surface!=null)surface.Set("mute","yes");
                    VideoNote(name+" "+t.ElapsedMilliseconds+" "+ReadSurface());
                    await WaitUntil(()=>surface==null,4900);
                    VideoNote("ended surface="+(surface!=null)+" photo="+photo.Opacity);
                }
            }
        }catch(Exception e){VideoNote(e.ToString());}
        finally{VideoNote("done");Close();}
    }
}
