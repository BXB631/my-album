using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Diagnostics;
using System.Windows;
using System.Windows.Media;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Threading;
using System.Threading.Tasks;

partial class Viewer {
    static bool IsVideo(string path){
        switch(Path.GetExtension(path).ToLowerInvariant()){
            case ".mp4":case ".mov":case ".m4v":case ".webm":case ".avi":case ".mkv":return true;
            default:return false;
        }
    }
    static int CompareNames(string a,string b){
        return StrCmpLogicalW(Path.GetFileName(a),Path.GetFileName(b));
    }
    static string[] MixedList(string[] all,Dictionary<string,string> links){
        var hidden=new HashSet<string>(links.Values,StringComparer.OrdinalIgnoreCase);
        var items=all.Where(p=>Supported(p) || (IsVideo(p) && !hidden.Contains(p))).ToArray();
        Array.Sort(items,CompareNames);
        return items;
    }
    // Resolve mismatched identifiers without delaying folder open or re-reading
    // all Live Photo files while the user is navigating.
    void RestoreMovie(string image,string companion){
        string existing;
        if(!pairs.TryGetValue(image,out existing) || existing!=companion)return;
        pairs.Remove(image);
        pairCache.Remove(image);
        // The library owns chronological order and restores mismatches on rescan.
        if(inLibrary)return;
        int pos=Array.BinarySearch(files,companion,Comparer<string>.Create(CompareNames));
        if(pos>=0)return;
        pos=~pos;
        var items=files.ToList();
        items.Insert(pos,companion);
        files=items.ToArray();
        if(index>=pos)index++;
        foreach(var e in recent)if(e.position>=pos)e.position++;
        var queued=ahead.ToArray();
        ahead.Clear();
        foreach(int i in queued)ahead.Enqueue(i>=pos?i+1:i);
        SetCounter();
    }
    readonly Button zoomButton=new Button(),systemButton=new Button();
    void SetCounter(){
        SyncHeader();
        UpdateFilm();
    }
    readonly DockPanel controls=new DockPanel{Visibility=Visibility.Collapsed,Margin=new Thickness(12,4,12,6)};
    readonly TextBlock clockText=new TextBlock{Foreground=Brushes.White,Margin=new Thickness(10,0,10,0),VerticalAlignment=VerticalAlignment.Center};
    readonly Button transport=new Button(),sound=new Button(),expand=new Button();
    readonly Slider seek=new Slider{Minimum=0,Maximum=1,IsMoveToPointEnabled=true,Focusable=false,VerticalAlignment=VerticalAlignment.Center};
    readonly Slider volume=new Slider{Width=90,Minimum=0,Maximum=1,Value=1,IsMoveToPointEnabled=true,Focusable=false,VerticalAlignment=VerticalAlignment.Center};
    readonly DispatcherTimer progress=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(150)};
    MediaElement video;
    string videoPath,videoTemp;
    Process converting;
    bool paused,ended,muted,seeking,ticking,opened,fullscreen;
    DispatcherTimer openTimeout;
    WindowState previousState;
    WindowStyle previousStyle;
    ResizeMode previousResize;

    static string TimeLabel(double seconds){
        var time=TimeSpan.FromSeconds(Math.Max(0,seconds));
        return time.TotalHours>=1?String.Format("{0}:{1:00}:{2:00}",(int)time.TotalHours,time.Minutes,time.Seconds):String.Format("{0:00}:{1:00}",time.Minutes,time.Seconds);
    }
    void BuildControls(DockPanel root){
        root.Children.Add(controls);
        var left=new StackPanel{Orientation=Orientation.Horizontal};
        var right=new StackPanel{Orientation=Orientation.Horizontal};
        DockPanel.SetDock(right,Dock.Right);
        Add(left,"暂停",ToggleVideo,transport);left.Children.Add(clockText);
        Add(right,"静音",Mute,sound);right.Children.Add(volume);
        Add(right,"全屏",FullScreen,expand);
        controls.Children.Add(left);controls.Children.Add(right);controls.Children.Add(seek);
        volume.ValueChanged+=delegate{muted=false;SetAudio();};
        seek.PreviewMouseLeftButtonDown+=delegate{seeking=true;};
        seek.LostMouseCapture+=delegate{seeking=false;};
        seek.PreviewMouseLeftButtonUp+=delegate{seeking=false;};
        seek.ValueChanged+=delegate{
            if(!ticking && opened && (video!=null || surface!=null)){
                ended=false;
                if(surface!=null)surface.Seek(seek.Value);else video.Position=TimeSpan.FromSeconds(seek.Value);
                clockText.Text=TimeLabel(seek.Value)+" / "+TimeLabel(seek.Maximum);
            }
        };
        progress.Tick+=delegate{UpdateClock();};
    }
    void UpdateClock(){
        if(!opened || (video==null && surface==null) || seeking)return;
        var pos=ended?seek.Maximum:surface!=null?surface.Number("time-pos"):video.Position.TotalSeconds;
        ticking=true;seek.Value=pos;ticking=false;
        clockText.Text=TimeLabel(pos)+" / "+TimeLabel(seek.Maximum);
    }
    void FullScreen(){
        var frame=System.Windows.Shell.WindowChrome.GetWindowChrome(this);
        fullscreen=!fullscreen;
        if(fullscreen){
            previousState=WindowState;previousStyle=WindowStyle;previousResize=ResizeMode;
            WindowState=WindowState.Normal;WindowStyle=WindowStyle.None;ResizeMode=ResizeMode.NoResize;
            frame.ResizeBorderThickness=new Thickness(0);
            WindowState=WindowState.Maximized;
        }else{
            WindowState=WindowState.Normal;WindowStyle=previousStyle;ResizeMode=previousResize;
            frame.ResizeBorderThickness=new Thickness(5);
            WindowState=previousState;
        }
        FitWorkArea();
        frame.CaptionHeight=fullscreen?0:48;
        fullToggle.Content=fullscreen?"退出全屏    F11":"全屏    F11";
        PlaceEdges();
        expand.Content=fullscreen?"退出全屏":"全屏";
    }
    void SetAudio(){
        sound.Content=muted?"取消静音":"静音";
        if(surface!=null && videoPath!=null){
            surface.Set("mute",muted?"yes":"no");
            surface.Set("volume",Math.Round(100*volume.Value).ToString());
        }
        if(video!=null){video.IsMuted=muted;video.Volume=volume.Value;}
    }
    void Mute(){muted=!muted;SetAudio();}
    void ToggleVideo(){
        if(!opened)return;
        if(surface!=null){
            if(ended){surface.Seek(0);ended=false;}
            paused=!paused;surface.Set("pause",paused?"yes":"no");
            transport.Content=paused?"播放":"暂停";UpdateClock();return;
        }
        if(video==null)return;
        if(paused){
            if(ended){video.Position=TimeSpan.Zero;ended=false;}
            video.Play();transport.Content="暂停";paused=false;
        }else{
            video.Pause();transport.Content="播放";paused=true;
        }
        UpdateClock();
    }
    void ReleaseVideo(){
        CloseSurface();progress.Stop();
        if(openTimeout!=null){openTimeout.Stop();openTimeout=null;}
        var old=video;video=null;opened=false;seeking=false;
        if(old!=null){stage.Children.Remove(old);old.Close();}
    }
    VideoSurface heldSurface;
    MediaElement heldVideo;
    string heldTemp;
    void ReleaseHeldFrame(){
        if(heldSurface!=null){
            heldSurface.Shutdown();
            stage.Children.Remove(heldSurface);
            heldSurface.Dispose();heldSurface=null;SyncEdgeHosts();
        }
        if(heldVideo!=null){
            stage.Children.Remove(heldVideo);
            heldVideo.Close();heldVideo=null;
        }
        Cleanup(heldTemp);heldTemp=null;
    }
    void StopVideo(bool switching=false){
        if(!switching)ReleaseHeldFrame();
        if(videoPath==null)return;
        if(switching && opened){
            ReleaseHeldFrame();
            if(surface!=null){
                surface.Hold();
                heldSurface=surface;surface=null;
            }else if(video!=null){
                video.IsMuted=true;video.Pause();
                heldVideo=video;video=null;
                heldTemp=videoTemp;videoTemp=null;
            }
        }
        ReleaseVideo();
        if(converting!=null){
            try{converting.Kill();}catch(InvalidOperationException){}catch(System.ComponentModel.Win32Exception){}
            converting=null;
        }
        Cleanup(videoTemp);videoTemp=null;videoPath=null;
        controls.Visibility=Visibility.Collapsed;
        mode.Visibility=zoomButton.Visibility=Visibility.Visible;
        systemButton.Content="系统照片    P";PlaceEdges();
    }
    void ShowVideo(string path,int id){
        videoPath=displayed=path;showingSmall=false;ResetScale();
        mode.Visibility=zoomButton.Visibility=Visibility.Collapsed;
        controls.Visibility=Visibility.Visible;systemButton.Content="系统播放    P";PlaceEdges();
        transport.Content="播放";transport.IsEnabled=seek.IsEnabled=false;
        seek.Value=0;seek.Maximum=1;clockText.Text="00:00 / --:--";
        stage.Cursor=Cursors.Arrow;
        SetCounter();info.Text="正在打开视频…";
        PlayManaged(path,false);
    }
    // Read the track transform from the QuickTime movie header, even when
    // the movie metadata is larger than the Live Photo identifier tail.
    static int[] Rotation(string path){
        var result=new int[3];
        try{
            using(var r=new BinaryReader(File.OpenRead(path))){
                var f=r.BaseStream;
                while(f.Position+8<=f.Length){
                    long start=f.Position;
                    long size=(uint)System.Net.IPAddress.NetworkToHostOrder(r.ReadInt32());
                    var type=System.Text.Encoding.ASCII.GetString(r.ReadBytes(4));
                    if(size==1)size=System.Net.IPAddress.NetworkToHostOrder(r.ReadInt64());
                    if(size<f.Position-start || size>f.Length-start)break;
                    if(type=="moov"){
                        var b=r.ReadBytes((int)Math.Min(1024*1024,start+size-f.Position));
                        int t=System.Text.Encoding.ASCII.GetString(b).IndexOf("tkhd",StringComparison.Ordinal);
                        if(t<0 || t+100>b.Length)break;
                        int offset=t+(b[t+4]==1?56:44);
                        Func<int,int> val=i=>System.Net.IPAddress.NetworkToHostOrder(BitConverter.ToInt32(b,offset+i));
                        result[0]=val(4)==65536?90:val(4)==-65536?270:val(0)==-65536?180:0;
                        result[1]=val(36)>>16;result[2]=val(40)>>16;
                        break;
                    }
                    f.Position=start+size;
                }
            }
        }catch(IOException){}catch(UnauthorizedAccessException){}
        return result;
    }
    async void StartVideo(string source,int id,bool converted){
        int[] rotation=await Task.Run(()=>Rotation(source));
        if(id!=request || videoPath==null)return;
        var p=video=new MediaElement{LoadedBehavior=MediaState.Manual,UnloadedBehavior=MediaState.Manual,
            Stretch=Stretch.Uniform,IsHitTestVisible=false,Opacity=0};
        stage.Children.Add(p);SetAudio();
        openTimeout=new DispatcherTimer{Interval=TimeSpan.FromSeconds(6)};
        Action fail=()=>{
            if(video!=p || request!=id)return;
            ReleaseVideo();
            if(converted)VideoError();
            else ConvertVideo(videoPath,id);
        };
        openTimeout.Tick+=delegate{fail();};openTimeout.Start();
        p.MediaFailed+=delegate{fail();};
        p.MediaOpened+=delegate{
            if(video!=p || id!=request)return;
            if(p.NaturalVideoWidth==0){fail();return;}
            openTimeout.Stop();
            int w=p.NaturalVideoWidth,h=p.NaturalVideoHeight;
            int angle=rotation[0];
            if(angle==180 || (angle!=0 && (w>h)==(rotation[1]>rotation[2]))){
                p.LayoutTransform=new RotateTransform(angle);
                if(angle!=180){int tmp=w;w=h;h=tmp;}
            }
            paused=ended=false;transport.IsEnabled=true;transport.Content="暂停";
            double duration=p.NaturalDuration.HasTimeSpan?p.NaturalDuration.TimeSpan.TotalSeconds:0;
            seek.Maximum=duration;seek.IsEnabled=duration>0;
            opened=true;p.Opacity=1;
            photo.Visibility=Visibility.Hidden;photo.Source=null;
            ReleaseHeldFrame();UpdateClock();progress.Start();
            info.Text=converted?"兼容播放":"";
            if(DetailsOpen)ShowDetails();
        };
        p.MediaEnded+=delegate{
            if(video!=p || request!=id)return;
            ended=paused=true;transport.Content="重播";UpdateClock();
        };
        try{p.Source=new Uri(source);p.Play();}catch(Exception){fail();}
    }
    void VideoError(string reason="系统播放器不支持此格式"){
        transport.IsEnabled=seek.IsEnabled=false;
        Notice("视频无法播放，请尝试「系统播放」。"+reason);
    }
    async void ConvertVideo(string path,int id){
        string output=null;
        info.Text="正在准备兼容视频，可继续翻页…";
        transport.IsEnabled=seek.IsEnabled=false;
        try{
            var color=await Task.Run(()=>ColorArguments(path));
            if(request!=id || videoPath==null)return;
            output=TemporaryVideo();
            var args="-nostdin -loglevel error -i \""+path+"\" -map 0:v:0 -map 0:a:0? -c:v libx264 -preset veryfast -crf 18 -pix_fmt yuv420p "+color+" -vsync vfr -c:a aac \""+output+"\"";
            using(var proc=converting=Process.Start(new ProcessStartInfo(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"ffmpeg.exe"),args){UseShellExecute=false,CreateNoWindow=true,RedirectStandardError=true})){
                var error=proc.StandardError.ReadToEndAsync();await Task.Run(()=>proc.WaitForExit());var details=await error;
                if(id!=request)return;
                converting=null;
                if(proc.ExitCode!=0){VideoError("FFmpeg "+proc.ExitCode+" "+details.Trim());return;}
                videoTemp=output;StartVideo(output,id,true);
            }
        }catch(Exception ex){if(id==request){converting=null;VideoError(ex.Message);}}
        finally{if(videoTemp!=output)Cleanup(output);}
    }
    void SystemVideo(){
        if(videoPath==null)return;
        try{
            if(opened && !paused)ToggleVideo();
            foreach(var folder in new[]{Environment.SpecialFolder.ProgramFiles,Environment.SpecialFolder.ProgramFilesX86}){
                foreach(var exe in new[]{"PotPlayerMini64.exe","PotPlayerMini.exe"}){
                    var file=Path.Combine(Environment.GetFolderPath(folder),"DAUM","PotPlayer",exe);
                    if(File.Exists(file)){Process.Start(new ProcessStartInfo(file,"\""+videoPath+"\""){UseShellExecute=false});return;}
                }
            }
            Process.Start(new ProcessStartInfo(videoPath){UseShellExecute=true});
        }catch(Exception e){Notice(e.Message);}
    }
}


