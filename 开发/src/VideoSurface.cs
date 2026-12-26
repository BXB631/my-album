using System;
using System.IO;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Threading;

sealed class VideoSurface : HwndHost {
    const string Dll="libmpv-2.dll";
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]
    static extern IntPtr CreateWindowEx(int ex,string cls,string text,uint style,int x,int y,int w,int h,IntPtr parent,IntPtr menu,IntPtr inst,IntPtr param);
    [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr hwnd);
    [DllImport(Dll)] static extern IntPtr mpv_create();
    [DllImport(Dll)] static extern int mpv_initialize(IntPtr ctx);
    [DllImport(Dll)] static extern void mpv_terminate_destroy(IntPtr ctx);
    [DllImport(Dll)] static extern int mpv_set_option_string(IntPtr ctx,string key,string value);
    [DllImport(Dll)] static extern int mpv_set_property_string(IntPtr ctx,string key,string value);
    [DllImport(Dll)] static extern IntPtr mpv_get_property_string(IntPtr ctx,string key);
    [DllImport(Dll)] static extern void mpv_free(IntPtr ptr);
    [DllImport(Dll)] static extern IntPtr mpv_wait_event(IntPtr ctx,double timeout);
    [DllImport(Dll)] static extern int mpv_command_async(IntPtr ctx,ulong id,IntPtr[] args);

    IntPtr ctx;
    readonly DispatcherTimer timer=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(30)};
    readonly Stopwatch elapsed=new Stopwatch();
    bool ready,finished;
    public Action Started,Ended;
    public Action<string> Failed;

    protected override HandleRef BuildWindowCore(HandleRef parent) {
        var handle=CreateWindowEx(0,"static","",0x5E000000,0,0,1,1,parent.Handle,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero);
        return new HandleRef(this,handle);
    }
    protected override void DestroyWindowCore(HandleRef handle) {
        Shutdown();
        DestroyWindow(handle.Handle);
    }
    public void Hold(){
        timer.Stop();
        Set("mute","yes");Set("pause","yes");
    }
    public void Shutdown(){
        timer.Stop();
        var old=ctx;ctx=IntPtr.Zero;
        if(old!=IntPtr.Zero)Task.Run(()=>mpv_terminate_destroy(old));
    }
    void Option(string name,string value) {
        if(mpv_set_option_string(ctx,name,value)<0)throw new IOException(name+"="+value);
    }
    public void Set(string name,string value){
        if(ctx!=IntPtr.Zero)mpv_set_property_string(ctx,name,value);
    }
    public string Get(string name){
        if(ctx==IntPtr.Zero)return "";
        var data=mpv_get_property_string(ctx,name);
        if(data==IntPtr.Zero)return "";
        try{return Marshal.PtrToStringAnsi(data);}
        finally{mpv_free(data);}
    }
    public double Number(string key){
        double value;
        return double.TryParse(Get(key),NumberStyles.Float,CultureInfo.InvariantCulture,out value)?value:0;
    }
    public void Command(params string[] args) {
        if(ctx==IntPtr.Zero)return;
        var array=new IntPtr[args.Length+1];
        try{
            for(int i=0;i<args.Length;i++){
                var bytes=Encoding.UTF8.GetBytes(args[i]+"\0");
                array[i]=Marshal.AllocHGlobal(bytes.Length);
                Marshal.Copy(bytes,0,array[i],bytes.Length);
            }
            if(mpv_command_async(ctx,1,array)<0)throw new IOException(args[0]);
        }finally{foreach(var p in array)if(p!=IntPtr.Zero)Marshal.FreeHGlobal(p);}
    }
    public void Seek(double seconds){
        finished=false;
        Command("seek",seconds.ToString(CultureInfo.InvariantCulture),"absolute+exact");
    }
    void Initialize(bool live,double volume,bool mute,bool poster){
        if(Handle==IntPtr.Zero)throw new IOException("未创建播放窗口");
        ctx=mpv_create();
        if(ctx==IntPtr.Zero)throw new IOException("mpv_create");
        Option("pause","yes");
        Option("config","no");Option("load-scripts","no");Option("ytdl","no");
        Option("sub-auto","no");Option("audio-file-auto","no");Option("sid","no");
        Option("input-default-bindings","no");Option("input-vo-keyboard","no");
        Option("osc","no");Option("osd-level","0");
        Option("wid",Handle.ToInt64().ToString());
        Option("vo","gpu-next");Option("gpu-api","d3d11");
        Option("hwdec","d3d11va");Option("keep-open","yes");
        Option("target-prim","bt.709");Option("target-trc","srgb");
        Option("target-peak","203");Option("hdr-compute-peak","no");
        mpv_set_option_string(ctx,"gpu-shader-cache","yes");
        mpv_set_option_string(ctx,"gpu-shader-cache-dir",Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"cache","shaders"));
        Option("tone-mapping","spline");Option("gamut-mapping-mode","perceptual");
        Option("volume",Math.Round(100*volume).ToString());Option("mute",mute?"yes":"no");
        if(live)Option("panscan","1");
        if(poster){
            Option("audio","no");Option("screenshot-format","png");
            Option("screenshot-png-compression","1");
        }
        if(mpv_initialize(ctx)<0)throw new IOException("mpv_initialize");
    }
    public void Start(string path,bool live,double volume,bool mute){
        try{
            Initialize(live,volume,mute,false);
            Command("loadfile",path,"replace");
            elapsed.Start();
            timer.Tick+=Poll;
            timer.Start();
        }catch(Exception e){Failed(e.Message);}
    }
    public static int Posters(){
        var p=new HwndSourceParameters("Lumera posters",512,512){WindowStyle=unchecked((int)0x80000000)};
        using(var host=new HwndSource(p)){
            var view=new VideoSurface();
            host.RootVisual=view;
            var dispatcher=Dispatcher.CurrentDispatcher;
            dispatcher.BeginInvoke(DispatcherPriority.Background,new Action(async delegate{
                try{
                    view.Initialize(false,0,true,true);
                    using(var input=new StreamReader(Console.OpenStandardInput(),Encoding.UTF8))
                    using(var output=new StreamWriter(Console.OpenStandardOutput(),new UTF8Encoding(false)){AutoFlush=true}){
                        string line;
                        while((line=await input.ReadLineAsync())!=null){
                            var pair=line.Split('|');
                            var root=Path.Combine(Viewer.GalleryCache(),"thumbnails");
                            if(pair.Length!=2
                                || !String.Equals(Path.GetDirectoryName(Path.GetFullPath(pair[1])),root,StringComparison.OrdinalIgnoreCase)
                                || !File.Exists(pair[0]) || !pair[1].EndsWith(".frame.png") || File.Exists(pair[1]))break;
                            output.WriteLine(await view.CapturePoster(pair[0],pair[1]));
                        }
                    }
                }catch(Exception e){Console.Error.WriteLine(e.Message);}
                finally{dispatcher.BeginInvokeShutdown(DispatcherPriority.Normal);}
            }));
            Dispatcher.Run();
            view.Shutdown();
        }
        return 0;
    }
    async Task<string> CapturePoster(string source,string destination){
        Command("loadfile",source,"replace");
        bool loaded=false,saving=false;
        var watch=Stopwatch.StartNew();
        while(watch.ElapsedMilliseconds<8000){
            var ev=mpv_wait_event(ctx,0);
            int type=Marshal.ReadInt32(ev);
            if(type==0){await Task.Delay(8);continue;}
            if(type==1 || (type==5 && Marshal.ReadInt32(ev,4)<0))break;
            if(type==8)loaded=true;
            if(type==7){
                var end=Marshal.ReadIntPtr(ev,16);
                if(loaded || end==IntPtr.Zero || Marshal.ReadInt32(end)==4)break;
            }
            if(type==21 && loaded && !saving){
                Command("screenshot-to-file",destination,"window");
                saving=true;
            }else if(type==5 && saving && File.Exists(destination)){
                return Get("dwidth")+" "+Get("dheight")+" "+Get("video-params/rotate");
            }
        }
        throw new IOException("没有生成视频封面");
    }
    void Poll(object sender,EventArgs args){
        while(ctx!=IntPtr.Zero){
            var ev=mpv_wait_event(ctx,0);
            var type=Marshal.ReadInt32(ev);
            if(type==0)break;
            if(type==1 || type==7 || (type==5 && Marshal.ReadInt32(ev,4)<0)){
                Failed("mpv event "+type);return;
            }
            if(type==21 && !ready){
                if(Number("video-params/w")<=0){Failed("没有视频画面");return;}
                ready=true;
                Started();
                Set("pause","no");
            }
            if(type==21)finished=false;
        }
        if(!ready && elapsed.ElapsedMilliseconds>5500){Failed("播放超时");return;}
        if(ready && !finished && Get("eof-reached")=="yes"){
            finished=true;Ended();
        }
    }
}

partial class Viewer {
    VideoSurface surface;
    string rendererError;
    void CloseSurface(){
        var old=surface;
        surface=null;
        if(old==null)return;
        old.Shutdown();
        stage.Children.Remove(old);
        old.Dispose();SyncEdgeHosts();
    }
    void PlayManaged(string path,bool isLive){
        var view=surface=new VideoSurface{IsHitTestVisible=false,Focusable=false,Visibility=Visibility.Hidden};
        rendererError=null;
        if(isLive)PositionMovie();
        view.Started=()=>{
            if(surface!=view)return;
            SyncEdgeHosts();view.Visibility=Visibility.Visible;
            if(isLive){
                live.Content="停止实况";
                PositionMovie();
                photo.Opacity=0;
            }else{
                paused=ended=false;opened=true;
                photo.Visibility=Visibility.Hidden;photo.Source=null;
                ReleaseHeldFrame();
                transport.IsEnabled=true;transport.Content="暂停";
                seek.Maximum=view.Number("duration");seek.IsEnabled=seek.Maximum>0;
                UpdateClock();progress.Start();
                var trc=view.Get("video-params/gamma");
                var prim=view.Get("video-params/primaries");
                var label=view.Get("video-params/colormatrix")=="dolbyvision"?"Dolby Vision → SDR":
                    (trc=="hlg" || trc=="pq")?trc.ToUpperInvariant()+" → SDR":
                    prim.Contains("p3")?"P3 → sRGB":"原视频";
                info.Text=label;
                if(DetailsOpen)ShowDetails();
            }
        };
        view.Ended=()=>{
            if(surface!=view)return;
            if(isLive){StopLive();return;}
            ended=paused=true;transport.Content="重播";UpdateClock();
        };
        view.Failed=reason=>{
            if(surface!=view)return;
            rendererError=reason;
            CloseSurface();
            if(isLive){photo.Opacity=1;Fallback();}
            else{progress.Stop();opened=false;ConvertVideo(path,request);}
        };
        view.Loaded+=delegate{
            if(surface==view)view.Start(path,isLive,isLive?1:volume.Value,!isLive && muted);
        };
        stage.Children.Add(view);
    }

    static string ColorArguments(string path) {
        var dir=AppDomain.CurrentDomain.BaseDirectory;
        using(var proc=Process.Start(new ProcessStartInfo(Path.Combine(dir,@"runtime\node.exe"),
            "\""+Path.Combine(dir,@"gallery\lib\video-color.js")+"\" \""+path+"\""){
            UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true})){
            var command=proc.StandardOutput.ReadToEnd().Trim();
            proc.WaitForExit();
            if(proc.ExitCode!=0 || !command.StartsWith("-vf "))throw new IOException("无法读取视频颜色信息");
            return command;
        }
    }
}
