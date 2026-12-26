using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Diagnostics;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;

partial class Viewer {
    static Dictionary<string,string> Pair(string[] paths){
        var movies=new HashSet<string>(paths.Where(p=>Path.GetExtension(p).Equals(".mov",StringComparison.OrdinalIgnoreCase)),StringComparer.OrdinalIgnoreCase);
        var pairs=new Dictionary<string,string>();
        foreach(var p in paths.OrderBy(x=>x,StringComparer.Ordinal)){
            if(!new[]{".heic",".heif",".hif",".jpg",".jpeg"}.Contains(Path.GetExtension(p).ToLowerInvariant()))continue;
            var stem=Path.Combine(Path.GetDirectoryName(p),Path.GetFileNameWithoutExtension(p));
            foreach(var m in new[]{stem+".MOV",stem+"_HEVC.MOV"}){
                if(!movies.Remove(m))continue;
                pairs[p]=m;break;
            }
        }
        return pairs;
    }
    static string[] Identifiers(string path,bool video,Action<int> rotation){
        
        using(var file=File.OpenRead(path)){
            var data=new byte[(int)Math.Min(file.Length,262144)];
            if(video)file.Position=file.Length-data.Length;
            var text=System.Text.Encoding.ASCII.GetString(data,0,file.Read(data,0,data.Length));
            if(video){
                int t=text.IndexOf("tkhd",StringComparison.Ordinal);
                if(t>=0 && t+92<=text.Length){
                    int offset=t+(data[t+4]==1?56:44);
                    var a=System.Net.IPAddress.NetworkToHostOrder(BitConverter.ToInt32(data,offset));
                    var b=System.Net.IPAddress.NetworkToHostOrder(BitConverter.ToInt32(data,offset+4));
                    rotation(b==65536?90:b==-65536?270:a==-65536?180:0);
                }
            }
            if(video && !text.Contains("com.apple.quicktime.content.identifier"))return new string[0];
            return System.Text.RegularExpressions.Regex.Matches(text,@"[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}",System.Text.RegularExpressions.RegexOptions.IgnoreCase)
                .Cast<System.Text.RegularExpressions.Match>().Select(x=>x.Value.ToLowerInvariant()).Distinct().ToArray();
        }
    }
    Dictionary<string,string> pairs=new Dictionary<string,string>();
    readonly Button live=new Button{Visibility=Visibility.Collapsed};
    string movie,temp;
    int generation,angle;
    Process encoding;
    MediaElement player;
    DispatcherTimer timeout;
    sealed class PairResult {
        public string path;
        public int rotation;
    }
    sealed class PairEntry {
        public long imageSize,imageTime,movieSize,movieTime;
        public Task<PairResult> result;
    }
    readonly Dictionary<string,PairEntry> pairCache=new Dictionary<string,PairEntry>();
    static PairResult InspectPair(string path,string m){
        int rotation=0;
        var ids=Identifiers(m,true,v=>rotation=v);
        var images=Identifiers(path,false,null);
        if(ids.Length!=0 && images.Length!=0 && !ids.Intersect(images).Any())return null;
        return new PairResult{path=m,rotation=rotation};
    }
    async Task<PairResult> ValidatePair(string path,string m){
        var folder=pairs;
        var result=await Task.Run(()=>InspectPair(path,m));
        if(result==null && pairs==folder)RestoreMovie(path,m);
        return result;
    }
    Task<PairResult> PairFor(string path){
        string m;
        if(!pairs.TryGetValue(path,out m))return null;
        try{
            var image=new FileInfo(path);var video=new FileInfo(m);
            long imageSize=image.Length,imageTime=image.LastWriteTimeUtc.Ticks;
            long movieSize=video.Length,movieTime=video.LastWriteTimeUtc.Ticks;
            PairEntry entry;
            if(pairCache.TryGetValue(path,out entry) && entry.imageSize==imageSize &&
                entry.imageTime==imageTime && entry.movieSize==movieSize && entry.movieTime==movieTime &&
                !entry.result.IsFaulted)return entry.result;
            var result=ValidatePair(path,m);
            pairCache[path]=new PairEntry{imageSize=imageSize,imageTime=imageTime,
                movieSize=movieSize,movieTime=movieTime,result=result};
            return result;
        }catch(IOException){return null;}catch(UnauthorizedAccessException){return null;}
    }
    async void WarmPair(string path){
        var pending=PairFor(path);
        if(pending!=null)try{await pending;}catch(Exception){ /* Retry on demand. */ }
    }
    async void CheckPair(Task<PairResult> pending,int id){
        if(pending==null)return;
        try{
            var result=await pending;
            if(id!=request || result==null)return;
            movie=result.path;angle=result.rotation;live.Visibility=Visibility.Visible;
        }catch(Exception){ /* An unreadable companion must not block the still. */ }
    }
    void ReleasePlayer(){
        if(timeout!=null){timeout.Stop();timeout=null;}
        photo.Opacity=1;var old=player;player=null;
        if(old!=null){stage.Children.Remove(old);old.Close();}
    }
    static string TemporaryVideo(){
        var dir=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"cache");
        Directory.CreateDirectory(dir);
        return Path.Combine(dir,Guid.NewGuid().ToString("N")+".mp4");
    }
    static void Cleanup(string file){
        if(file!=null)try{File.Delete(file);}catch(IOException){}catch(UnauthorizedAccessException){}
    }
    void StopLive(){
        generation++;livePreparing=false;
        if(videoPath==null)CloseSurface();
        ReleasePlayer();
        if(encoding!=null){try{encoding.Kill();}catch(InvalidOperationException){}encoding=null;}
        Cleanup(temp);temp=null;live.Content="◎  实况";
    }
    void ToggleLive(){
        if(movie==null)return;
        if(surface!=null || player!=null || encoding!=null || livePreparing){StopLive();return;}
        Fit();live.Content="打开中…";PlayManaged(movie,true);
    }
    void PositionMovie(){
        if(surface!=null && videoPath==null && movie!=null){
            surface.Width=photo.Width;surface.Height=photo.Height;
            surface.RenderTransform=photo.RenderTransform;
        }
        if(player==null)return;
        bool swap=player.LayoutTransform is RotateTransform;
        player.Width=swap?photo.Height:photo.Width;player.Height=swap?photo.Width:photo.Height;player.RenderTransform=photo.RenderTransform;
    }
    void Play(string path,bool converted){
        var p=player=new MediaElement{LoadedBehavior=MediaState.Manual,UnloadedBehavior=MediaState.Manual,
            Stretch=Stretch.UniformToFill,Opacity=0,IsHitTestVisible=false,Volume=1};
        stage.Children.Add(p);PositionMovie();
        live.Content="打开中…";
        timeout=new DispatcherTimer{Interval=TimeSpan.FromSeconds(3)};
        Action failed=()=>{
            if(player!=p)return;
            ReleasePlayer();
            if(!converted)Fallback();
            else {StopLive();Notice("实况视频无法播放");}
        };
        timeout.Tick+=delegate{failed();};timeout.Start();
        p.MediaFailed+=delegate{failed();};
        p.MediaEnded+=delegate{if(player==p)StopLive();};
        p.MediaOpened+=delegate{
            if(player!=p)return;
            if(p.NaturalVideoWidth==0){failed();return;}
            if(!converted && (p.NaturalVideoWidth>p.NaturalVideoHeight)!=(photo.Width>photo.Height)){
                if(angle!=90 && angle!=270){failed();return;}
                p.LayoutTransform=new RotateTransform(angle);PositionMovie();
            }
            timeout.Stop();p.Opacity=1;photo.Opacity=0;live.Content="停止实况";
        };
        try{p.Source=new Uri(path);p.Play();}catch(Exception){failed();}
    }
    bool livePreparing;
    async void Fallback(){
        int id=generation;
        string output=null;
        live.Content="准备中…";
        try{
            livePreparing=true;
            var path=movie;
            var color=await Task.Run(()=>ColorArguments(path));
            if(generation!=id)return;
            livePreparing=false;
            output=TemporaryVideo();
            using(var proc=encoding=Process.Start(new ProcessStartInfo(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"ffmpeg.exe"),
                "-nostdin -loglevel error -i \""+movie+"\" -map 0:v:0 -map 0:a:0? -c:v libx264 -preset ultrafast -crf 16 -pix_fmt yuv420p "+color+" -vsync vfr -c:a aac \""+output+"\""){UseShellExecute=false,CreateNoWindow=true})){
                await Task.Run(()=>proc.WaitForExit());
                if(id!=generation)return;
                encoding=null;
                if(proc.ExitCode!=0)throw new IOException("FFmpeg "+proc.ExitCode);
                temp=output;Play(output,true);
            }
        }catch(Exception ex){if(id==generation){livePreparing=false;encoding=null;StopLive();Notice("实况视频无法播放，请检查 MOV 和 ffmpeg.exe "+ex.Message);}}
        finally{if(temp!=output)Cleanup(output);}
    }
}



