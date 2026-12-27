using System;
using System.IO;
using System.Linq;
using System.Diagnostics;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Controls;
using System.Windows.Input;
using System.Threading.Tasks;

partial class Viewer : Window {
    string[] files=new string[0];
    readonly Image photo = new Image { Stretch=Stretch.Uniform };
    readonly TextBlock info = new TextBlock { Foreground=Brushes.Silver, Margin=new Thickness(16,8,0,10) };
    readonly Button mode = new Button();
    int index, request;
    bool managed=true, actual;
    readonly Grid stage = new Grid { ClipToBounds=true, Background=Brushes.Black };
    Point anchor;
    double dx,dy;
    static BitmapSource DisplayPixels(BitmapSource pixels,BitmapFrame frame,bool manage){
        if(manage){
            // WIC cannot apply this transform directly to RGB48. Add opaque
            // alpha without quantizing the 16-bit channels before conversion.
            BitmapSource input=pixels;
            if(pixels.Format==PixelFormats.Rgb48)
                input=new FormatConvertedBitmap(pixels,PixelFormats.Rgba64,null,0);
            try{
                var profiles=frame.ColorContexts;
                if(profiles!=null){
                    foreach(var profile in profiles){
                        if(profile==null)continue;
                        try{
                            return new ColorConvertedBitmap(input,profile,new ColorContext(PixelFormats.Bgra32),PixelFormats.Bgra32);
                        }catch(FileFormatException){
                            // JPEG can supply both an invalid ICC profile and a usable EXIF context.
                        }catch(NotSupportedException){
                            // The next context may support this source format.
                        }
                    }
                }
            }catch(FileFormatException){ /* Unreadable profile metadata only. */ }
        }
        return new FormatConvertedBitmap(pixels,PixelFormats.Bgra32,null,0);
    }
    static BitmapSource ConvertFrame(Stream file,bool icc) {
            var b=BitmapFrame.Create(file,BitmapCreateOptions.PreservePixelFormat | BitmapCreateOptions.IgnoreColorProfile, BitmapCacheOption.OnDemand);
            var result=DisplayPixels(b,b,icc);
            var input=file as FileStream;
            if(input!=null && (input.Name.EndsWith(".jpg",StringComparison.OrdinalIgnoreCase)||input.Name.EndsWith(".jpeg",StringComparison.OrdinalIgnoreCase))){
                result=OrientJpeg(result,b.Metadata as BitmapMetadata);
            }
            return result;
    }
    static BitmapSource OrientJpeg(BitmapSource result,BitmapMetadata metadata){
        
                int orientation=1;
                try{if(metadata!=null)orientation=Convert.ToInt32(metadata.GetQuery("/app1/ifd/{ushort=274}"));}catch(NotSupportedException){}
                if(orientation>=2 && orientation<=8){
                    var transform=new TransformGroup();
                    if(orientation==2 || orientation==4 || orientation==5 || orientation==7)transform.Children.Add(new ScaleTransform(-1,1));
                    int angle=orientation==3 || orientation==4?180:orientation==6 || orientation==7?90:orientation==5 || orientation==8?270:0;
                    if(angle!=0)transform.Children.Add(new RotateTransform(angle));
                    result=new TransformedBitmap(result,transform);
                }
            return result;
    }
    static BitmapSource Decode(string path,bool icc){
        using(var file=File.OpenRead(path)){
            var copy=new WriteableBitmap(ConvertFrame(file,icc));
            copy.Freeze();
            return copy;
        }
    }
    sealed class Decoder {
    readonly bool preview;
    public Decoder(bool small=false){preview=small;}
    Process worker;
    BinaryReader reader;
    byte[] transfer;
    BinaryWriter writer;
    readonly object sync=new object();
    public void StopWorker(){
        if(worker==null)return;
        try{if(writer!=null)writer.Dispose();}catch(IOException){}
        try{if(reader!=null)reader.Dispose();}catch(IOException){}
        worker.Dispose();worker=null;reader=null;writer=null;
    }
    public BitmapSource ReadPhoto(string path,bool icc) {
        lock(sync){
            try{return ReadFrame(path,icc);}
            catch(EndOfStreamException){return ReadFrame(path,icc);}
        }
    }
    BitmapSource ReadFrame(string path,bool icc){
            bool received=false;
            try {
                if(worker==null || worker.HasExited){
                    StopWorker();
                    var start=new ProcessStartInfo(Process.GetCurrentProcess().MainModule.FileName,
                        "exec \""+typeof(Viewer).Assembly.Location+"\" --worker") {
                        UseShellExecute=false, RedirectStandardInput=true, RedirectStandardOutput=true, CreateNoWindow=true
                    };
                    worker=Process.Start(start);
                    writer=new BinaryWriter(worker.StandardInput.BaseStream);
                    reader=new BinaryReader(worker.StandardOutput.BaseStream);
                }
                writer.Write(path); writer.Write(icc);writer.Write(preview);writer.Flush();
                int w=reader.ReadInt32(),h=reader.ReadInt32();
                if(w==0){var error=reader.ReadString();received=true;throw new IOException(error);}
                if(w<1 || h<1 || (long)w*h>120000000) throw new IOException("图片尺寸异常");
                // Transfer straight into the final bitmap in small chunks, without
                // allocating a second managed 93 MiB frame for each 24 MP photo.
                var src=new WriteableBitmap(w,h,96,96,PixelFormats.Bgra32,null);
                if(transfer==null)transfer=new byte[256*1024];
                src.Lock();
                try{
                    int bytes=checked(w*h*4);
                    for(int offset=0;offset<bytes;){
                        int count=reader.Read(transfer,0,Math.Min(transfer.Length,bytes-offset));
                        if(count<=0)throw new EndOfStreamException("系统解码中断");
                        System.Runtime.InteropServices.Marshal.Copy(transfer,0,IntPtr.Add(src.BackBuffer,offset),count);
                        offset+=count;
                    }
                    src.AddDirtyRect(new Int32Rect(0,0,w,h));
                }finally{src.Unlock();}
                src.Freeze();
                return src;
            } catch(IOException error) {
                StopWorker();
                if(received)throw;
                throw new EndOfStreamException("系统解码中断",error);
            } catch { StopWorker();throw; }
    }
    }
    static int Serve() {
        var input=new BinaryReader(Console.OpenStandardInput());
        var output=new BinaryWriter(Console.OpenStandardOutput());
        byte[] strip=null;
        try {
            while(true){
                var path=input.ReadString();bool apply=input.ReadBoolean();bool preview=input.ReadBoolean();
                bool sending=false;
                try {
                    using(var file=File.OpenRead(path)){
                        var b=preview?SmallFrame(file,apply):ConvertFrame(file,apply);
                        int w=b.PixelWidth,h=b.PixelHeight;
                        if((long)w*h>120000000)throw new IOException("图片尺寸异常");
                        if(!preview && path.EndsWith(".heic",StringComparison.OrdinalIgnoreCase) && w<=16384 && h>512){
                            // Bound temporary storage. A partial transfer must terminate the pipe on error.
                            int stride=checked(w*4),rows=256;
                            if(strip==null || strip.Length<stride*rows)strip=new byte[stride*rows];
                            for(int top=0;top<h;top+=rows){
                                int count=Math.Min(rows,h-top);
                                b.CopyPixels(new Int32Rect(0,top,w,count),strip,stride,0);
                                if(top==0){sending=true;output.Write(w);output.Write(h);}
                                output.Write(strip,0,stride*count);
                            }
                        }else{
                            var data=new byte[checked(w*h*4)];
                            b.CopyPixels(data,w*4,0);
                            output.Write(w);output.Write(h);output.Write(data);
                        }
                    }
                }catch(IOException ex){
                    if(sending || ex is EndOfStreamException)return 0;
                    output.Write(0);output.Write(0);output.Write(ex.Message);
                }catch(Exception ex){
                    if(sending)return 1;
                    output.Write(0);output.Write(0);output.Write(ex.Message);
                }
                output.Flush();
                // WIC holds native frame storage until the frame wrapper is finalized.
                // Only the isolated original-image worker collects, never the UI.
                if(!preview)GC.Collect(2,GCCollectionMode.Forced,true);
            }
        } catch(IOException){return 0;}
    }
    static BitmapSource SmallFrame(FileStream file,bool apply){
        var ext=Path.GetExtension(file.Name).ToLowerInvariant();
        if(ext==".heic" || ext==".heif" || ext==".hif"){
            var frame=BitmapFrame.Create(file,BitmapCreateOptions.PreservePixelFormat|BitmapCreateOptions.IgnoreColorProfile,BitmapCacheOption.OnDemand);
            var thumb=frame.Thumbnail;
            if(thumb==null || thumb.PixelWidth>2048 || thumb.PixelHeight>2048)throw new IOException("没有内置预览");
            return DisplayPixels(thumb,frame,apply);
        }
        if(apply && (ext==".jpg" || ext==".jpeg" || ext==".png")){
            var cached=WindowsPreview(file.Name);
            if(cached!=null)return cached;
        }
        BitmapMetadata metadata=null;
        if(ext==".jpg" || ext==".jpeg"){
            using(var other=File.OpenRead(file.Name)){
                var frame=BitmapFrame.Create(other,BitmapCreateOptions.IgnoreColorProfile,BitmapCacheOption.OnDemand);
                metadata=frame.Metadata as BitmapMetadata;
                return OrientJpeg(ScaledPreview(file,apply),metadata);
            }
        }
        return ScaledPreview(file,apply);
    }
    static BitmapSource ScaledPreview(FileStream file,bool apply){
        var image=new BitmapImage();
        image.BeginInit();image.StreamSource=file;image.DecodePixelWidth=512;
        image.CacheOption=BitmapCacheOption.OnLoad;
        if(!apply)image.CreateOptions=BitmapCreateOptions.IgnoreColorProfile;
        image.EndInit();
        return new FormatConvertedBitmap(image,PixelFormats.Bgra32,null,0);
    }
    static readonly int Workers=Math.Min(4,Math.Max(2,Environment.ProcessorCount/4));
    sealed class Entry {
        public string key;
        public int position;
        public Task<BitmapSource> task;
        public bool dropped, started;
        public long bytes;
    }
    readonly System.Collections.Generic.List<Entry> recent=new System.Collections.Generic.List<Entry>();
    readonly System.Collections.Generic.Queue<Decoder> idle=new System.Collections.Generic.Queue<Decoder>(Enumerable.Range(0,Workers).Select(i=>new Decoder()));
    readonly System.Threading.SemaphoreSlim gate=new System.Threading.SemaphoreSlim(Workers);
    // Keep decoded pixels in memory only. Leave room for the codec processes and WPF.
    const long MiB=1024L*1024;
    [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
    struct MemoryInfo {
        public uint size,load;
        public ulong total,available,commitLimit,commitLeft,virtualTotal,virtualFree,extended;
    }
    [System.Runtime.InteropServices.DllImport("kernel32.dll")]
    static extern bool GlobalMemoryStatusEx(ref MemoryInfo memory);
    long budget=448*MiB;
    void UpdateBudget(){
        var mem=new MemoryInfo{size=64};
        if(!GlobalMemoryStatusEx(ref mem))return;
        ulong free=Math.Min(mem.available,mem.commitLeft)/1048576;
        // Hysteresis prevents bursts of transient WIC allocations flushing the whole window.
        if(free<768){budget=288*MiB;return;}
        if(free<1536){budget=Math.Max(384*MiB,budget-96*MiB);return;}
        if(free>3328 && mem.total>=16UL*1024*1024*1024)budget=1152*MiB;
        else if(free>2560 && budget<768*MiB)budget=768*MiB;
    }
    readonly System.Collections.Generic.Queue<int> ahead=new System.Collections.Generic.Queue<int>();
    int Priority(int i){
        int forward=(i-index)*direction;
        if(forward==0)return 0;
        if(forward<0)return forward==-1?2:-forward*2+2;
        return forward==1?1:forward<=4?forward+1:forward*2-3;
    }
    void Trim(){
        while(recent.Count(e=>e.bytes>0)>16 || recent.Sum(e=>e.bytes)>budget){
            var victim=recent.Where(e=>e.key!=currentKey && e.bytes>0)
                .OrderByDescending(e=>Priority(e.position)).FirstOrDefault();
            if(victim==null)break;
            Evict(victim);
        }
    }
    // Account for unfinished jobs before reserving another decode slot.
    bool CanWarm(int i){
        if(recent.Any(e=>e.position==i))return true;
        long estimate=recent.Where(e=>e.bytes>0).Select(e=>e.bytes).DefaultIfEmpty(94*MiB).Max();
        estimate=Math.Min(estimate,100*MiB);
        long reserved=recent.Where(e=>Priority(e.position)<=Priority(i))
            .Sum(e=>e.bytes==0?estimate:e.bytes);
        return reserved+estimate<=budget || Priority(i)<=2;
    }
    int direction=1, folderVersion;
    string displayed;
    bool shownManaged=true;
    void Evict(Entry entry){entry.dropped=true;recent.Remove(entry);}
    async Task<BitmapSource> Fetch(Entry entry,string path,bool apply){
        await gate.WaitAsync();
        var decoder=idle.Dequeue();
        try{
            if(entry.dropped)throw new OperationCanceledException();
            entry.started=true;
            var src=await Task.Run(()=>decoder.ReadPhoto(path,apply));
            entry.bytes=4L*src.PixelWidth*src.PixelHeight;
            if(!entry.dropped)Trim();
            return src;
        }finally{
            idle.Enqueue(decoder);gate.Release();
            SchedulePump();
        }
    }
    string currentKey;
    static string PhotoKey(string path,bool apply){
        var file=new FileInfo(path);
        return path+"|"+file.LastWriteTimeUtc.Ticks+"|"+file.Length+"|"+apply;
    }
    Task<BitmapSource> GetPhoto(int i,bool apply,bool foreground){
        var path=FileAt(i);var key=PhotoKey(path,apply);
        if(foreground){
            currentKey=key;
            foreach(var obsolete in recent.Where(e=>e.key!=key && !e.started).ToArray())Evict(obsolete);
        }
        var entry=recent.FirstOrDefault(e=>e.key==key);
        if(entry!=null)recent.Remove(entry);
        if(entry==null || entry.task.IsFaulted || entry.task.IsCanceled){
            foreach(var stale in recent.Where(e=>e.position==i).ToArray())Evict(stale);
            entry=new Entry{key=key,position=i};
            entry.task=Fetch(entry,path,apply);
        }
        recent.Add(entry);

        return entry.task;
    }
    async void Warm(int i){
        try{
            var path=FileAt(i);
            var photoTask=GetPhoto(i,managed,false);
            WarmPair(path);
            await photoTask;
        }catch(Exception){ /* A foreground request retries failed preloads. */ }
    }
    readonly System.Windows.Threading.DispatcherTimer idleTimer=new System.Windows.Threading.DispatcherTimer{Interval=TimeSpan.FromSeconds(25)};
    void ReleaseIdle(){
        idleTimer.Stop();
        if(OnHome)foreach(var entry in recent.ToArray())Evict(entry);
        if(ahead.Count>0 || idle.Count!=Workers)return;
        foreach(var decoder in idle)decoder.StopWorker();
        if(smallGate.CurrentCount==1)smallDecoder.StopWorker();
        previewStarted=false;
        UpdateBudget();Trim();
    }
    void SchedulePump(){
        Dispatcher.BeginInvoke(System.Windows.Threading.DispatcherPriority.Background,new Action(Pump));
    }
    void Pump(){
        // Only foreground requests may wait on the semaphore. Rebuild speculative
        // work from the latest direction instead of queuing stale decodes.
        bool loading=recent.Any(e=>e.key==currentKey && !e.task.IsCompleted);
        int reserve=loading?Math.Max(0,Workers-2):Workers>=3?1:0;
        while(ahead.Count>0 && gate.CurrentCount>reserve){
            int next=ahead.Dequeue();
            if(!CanWarm(next))continue;
            Warm(next);
        }
        if(ahead.Count==0 && idle.Count==Workers)idleTimer.Start();
    }
    async void StartNeighbours(int id){
        await Task.Delay(450);
        if(id==request)Plan(0);
    }
    void Plan(int delta){
        ahead.Clear();
        UpdateBudget();
        Trim();
        int[] offsets=delta==0?new[]{1,2,-1,3,4,5,6,7}:new[]{1,2,3,4,-1,5,6,7};
        foreach(int step in offsets){
            int i=index+step*direction;
            if(FileAt(i)!=null && !IsVideo(FileAt(i)) && !ahead.Contains(i))ahead.Enqueue(i);
        }
        SchedulePump();
    }
    readonly Decoder smallDecoder=new Decoder(true);
    readonly System.Threading.SemaphoreSlim smallGate=new System.Threading.SemaphoreSlim(1);
    readonly Stopwatch scrollClock=Stopwatch.StartNew();
    const int FastIntervalMs=235;
    int burst;
    bool previewStarted;
    async void PreparePreview(string path){
        if(previewStarted || !path.EndsWith(".heic",StringComparison.OrdinalIgnoreCase))return;
        previewStarted=true;
        await smallGate.WaitAsync();
        try{await Task.Run(()=>smallDecoder.ReadPhoto(path,true));}
        catch(Exception){}
        finally{smallGate.Release();}
    }
    bool showingSmall;
    async void Preview(string path,int id,bool apply,int delay=0){
        string name=apply?ThumbAt(index):null;
        if(delay>0)await Task.Delay(delay);
        if(id!=request || displayed==path)return;
        await smallGate.WaitAsync();
        try{
            if(id!=request || displayed==path)return;
            var thumb=await Task.Run(()=>ReadCachedThumb(name) ?? smallDecoder.ReadPhoto(path,apply));
            if(id!=request || displayed==path)return;
            ResetScale();showingSmall=true;displayed=path;
            photo.Visibility=Visibility.Visible;photo.Source=thumb;LayoutPhoto();
            ReleaseHeldFrame();
            SetCounter();info.Text="快速预览";
        }catch(Exception){ /* Keep the last frame when no embedded preview exists. */ }
        finally{smallGate.Release();}
    }
    async void VideoPoster(string path,int id){
        var name=ThumbAt(index);
        if(displayed==path && showingSmall && photo.Source!=null)return;
        if(name==null)return;
        var poster=await Task.Run(()=>ReadCachedThumb(name));
        if(id!=request || opened || poster==null)return;
        ResetScale();
        photo.Source=poster;photo.Visibility=Visibility.Visible;LayoutPhoto();
        ReleaseHeldFrame();
        displayed=path;SetCounter();
    }
    void Compare() {
        if(videoPath!=null){SystemVideo();return;}
        OpenSource("photos");
    }
    void Toggle(){if(videoPath!=null)return;managed=!managed; Load(0,true);}
    int navigation;
    async void Load(int delta,bool reportColor=false) {
        int target=index+delta;
        if(target<0 || target>=ItemCount)return;
        int move=++navigation;
        if(FileAt(target)==null){
            int version=folderVersion,expected=request;
            bool found=await ReadAround(target,move);
            if(move!=navigation || version!=folderVersion || request!=expected || closed)return;
            if(!found){Notice("列表读取失败，请重试或返回图库刷新");return;}
        }
        EndZoom();savedView=null;pendingPixels=null;
        if(stage.IsMouseCaptured)stage.ReleaseMouseCapture();
        StopVideo(true);StopLive();movie=null;live.Visibility=Visibility.Collapsed;index=target;
        var path=FileAt(index);var apply=managed;int id=++request;
        ClearNotice();UpdateFilm();
        try {
            if(delta!=0)direction=Math.Sign(delta);
            idleTimer.Stop();
            ahead.Clear();
            burst=delta!=0 && scrollClock.ElapsedMilliseconds<FastIntervalMs?Math.Min(2,burst+1):0;
            scrollClock.Restart();
            PreloadPage();
            if(IsVideo(path)){
                VideoPoster(path,id);
                currentKey=null;
                foreach(var stale in recent.Where(e=>!e.started).ToArray())Evict(stale);
                if(burst>=2){
                    info.Text="视频    ·    "+Path.GetFileName(path);
                    await Task.Delay(FastIntervalMs);
                    if(id!=request)return;
                }
                ShowVideo(path,id);Plan(delta);return;
            }
            if(delta!=0 && burst>=2){
                var key=PhotoKey(path,apply);
                var ready=recent.FirstOrDefault(e=>e.key==key);
                if(ready==null || ready.task.Status!=TaskStatus.RanToCompletion){
                    foreach(var obsolete in recent.Where(e=>!e.started && e.key!=key).ToArray())Evict(obsolete);
                    Preview(path,id,apply);
                    if(ready==null || !ready.started){
                        await Task.Delay(FastIntervalMs);
                        if(id!=request)return;
                    }
                }
            }
            var pending=GetPhoto(index,apply,true);
            var pairing=PairFor(path);
            bool hit=pending.Status==TaskStatus.RanToCompletion;
            if(!hit && displayed!=path)info.Text="正在打开 "+Path.GetFileName(path)+" …";
            if(!hit && burst<2){
                bool immediate=displayed==null || heldSurface!=null || heldVideo!=null;
                if(displayed!=path)Preview(path,id,apply,immediate?0:65);
                if(delta==0)StartNeighbours(id);
                else Plan(delta);
            }
            var src=await pending;
            if(id!=request)return;
            if(displayed!=path)ResetScale();
            showingSmall=false;displayed=path;shownManaged=apply;
            photo.Visibility=Visibility.Visible;photo.Source=src;LayoutPhoto();ReleaseHeldFrame();
            if(pendingPixels.HasValue){
                var point=pendingPixels.Value;ResetScale();DoubleTap(point);
            }
            SetCounter();
            mode.Content=apply?"色彩管理 · 开":"色彩管理 · 关";
            if(reportColor)Notice(apply?"色彩管理已开启，按照片的颜色配置显示":"色彩管理已关闭，跳过颜色转换",1.5);
            else info.Text="";
            CheckPair(pairing,id);
            PreparePreview(path);
            if(burst>=2 && hit){
                await Task.Delay(FastIntervalMs);
                if(id!=request)return;
                Plan(delta);
            }else if(hit || burst>=2)Plan(delta);
        } catch(Exception e) {
            if(id==request){
                request++;managed=shownManaged;
                Notice(Path.GetFileName(path)+" 打开失败，"+e.Message+(showingSmall && displayed==path?"（仅显示预览）":displayed!=null?"（仍显示上一张）":""));
            }
        }
    }
    static bool Supported(string path){
        switch(Path.GetExtension(path).ToLowerInvariant()){
            case ".hif":case ".heic":case ".heif":case ".jpg":case ".jpeg":case ".png":case ".bmp":case ".tif":case ".tiff":return true;
            default:return false;
        }
    }
    [System.Runtime.InteropServices.DllImport("shlwapi.dll",CharSet=System.Runtime.InteropServices.CharSet.Unicode,ExactSpelling=true)]
    static extern int StrCmpLogicalW(string left,string right);
    async void OpenPath(string path){
        int version=++folderVersion;
        try{
            var target=Path.GetFullPath(path);
            bool folder=Directory.Exists(target);
            var dir=folder?target:Path.GetDirectoryName(target);
            var result=await Task.Run(()=>{
                var all=Directory.GetFiles(dir);
                var links=Pair(all);
                var selected=target;
                if(!folder && IsVideo(target)){
                    var image=links.FirstOrDefault(pair=>String.Equals(pair.Value,target,StringComparison.OrdinalIgnoreCase)).Key;
                    if(image!=null){
                        try{
                            if(InspectPair(image,target)!=null)selected=image;
                            else links.Remove(image);
                        }catch(IOException){links.Remove(image);}catch(UnauthorizedAccessException){links.Remove(image);}
                    }
                }
                return new {items=MixedList(all,links),links,selected};
            });
            if(version!=folderVersion)return;
            var list=result.items;var start=folder?0:Array.FindIndex(list,x=>String.Equals(x,result.selected,StringComparison.OrdinalIgnoreCase));
            if(list.Length==0 || start<0)throw new IOException("没有找到支持的照片或视频");
            foreach(var e in recent.ToArray())Evict(e);
            inLibrary=false;ResetPages();pairCache.Clear();pairs=result.links;files=list;index=start;direction=1;managed=true;Load(0);
        }catch(Exception e){if(version==folderVersion)Notice(e.Message);}
    }
    void Choose(bool folder){
        if(folder){
            var t=typeof(Microsoft.Win32.OpenFileDialog).Assembly.GetType("Microsoft.Win32.OpenFolderDialog",true);
            var dialog=(Microsoft.Win32.CommonDialog)Activator.CreateInstance(t);
            if(dialog.ShowDialog(this)==true)OpenPath((string)t.GetProperty("FolderName").GetValue(dialog,null));
        }else{
            var dialog=new Microsoft.Win32.OpenFileDialog{Filter="照片和视频|*.hif;*.heic;*.heif;*.jpg;*.jpeg;*.png;*.bmp;*.tif;*.tiff;*.mov;*.mp4;*.m4v;*.webm;*.avi;*.mkv"};
            if(dialog.ShowDialog(this)==true)OpenPath(dialog.FileName);
        }
    }

    void LayoutPhoto() {
        var b=photo.Source as BitmapSource; if(b==null)return;
        var host=PresentationSource.FromVisual(this);if(host==null)return;
        var dpi=host.CompositionTarget.TransformToDevice;
        double w=b.PixelWidth/dpi.M11,h=b.PixelHeight/dpi.M22;
        double fit=Math.Min(stage.ActualWidth/w,stage.ActualHeight/h);
        if(fit<=0)return;
        if(actual)zoom=1/fit;
        double scale=fit*zoom;
        zoomButton.Content=actual?"适合窗口":"实际大小 (100%)";
        photo.Width=w*scale; photo.Height=h*scale;
        stage.Cursor=CanPan?Cursors.SizeAll:Cursors.Arrow;
        double x=Math.Max(0,(photo.Width-stage.ActualWidth)/2),y=Math.Max(0,(photo.Height-stage.ActualHeight)/2);
        dx=Math.Min(x,Math.Max(-x,dx)); dy=Math.Min(y,Math.Max(-y,dy));
        double left=(stage.ActualWidth-photo.Width)/2,top=(stage.ActualHeight-photo.Height)/2;
        Canvas.SetLeft(photo,left);
        Canvas.SetTop(photo,top);
        photo.RenderTransform=actual
            ?new TranslateTransform(Math.Round((left+dx)*dpi.M11)/dpi.M11-left,Math.Round((top+dy)*dpi.M22)/dpi.M22-top)
            :new TranslateTransform(dx,dy);
        PositionMovie();
    }
    Viewer(string initial) {
        // Changing the native title per photo can reset TranslucentTB's maximized appearance.
        Title="拾光 · Lumera";
        info.Text="打开照片、视频或文件夹，也可以直接拖入窗口";
        AllowDrop=true;
        Drop+=(s,e)=>{if(OnHome)return;var items=e.Data.GetData(DataFormats.FileDrop) as string[];if(items!=null && items.Length>0)OpenPath(items[0]);};
        Background=new SolidColorBrush(Color.FromRgb(20,21,24)); Width=1000; Height=760; MinWidth=680; MinHeight=360;
        WindowStartupLocation=WindowStartupLocation.CenterScreen;
        var shell=new Grid();Content=shell;BuildFrame(shell);
        var root=viewerPanel=new DockPanel{Background=Background,Focusable=true,FocusVisualStyle=null};shell.Children.Add(root);
        if(initial==null){root.Visibility=Visibility.Collapsed;Width=1300;Height=860;}
        BuildViewer(root,initial==null);
        RenderOptions.SetBitmapScalingMode(photo,BitmapScalingMode.HighQuality);
        var canvas=new Canvas();
        canvas.Children.Add(photo); stage.Children.Add(canvas);
        stage.SizeChanged+=delegate { LayoutPhoto(); };
        BindInput();
        idleTimer.Tick+=delegate{ReleaseIdle();};
        Closed+=delegate{EndZoom();DismissEdges();idleTimer.Stop();request++;folderVersion++;ahead.Clear();StopVideo();StopLive();CloseHome();};Loaded+=delegate {if(initial!=null)OpenPath(initial);else StartHome(shell);};
    }
    static void PrintResult(string path,bool use,BitmapSource b,long ms){
        int w=b.PixelWidth,h=b.PixelHeight;
        byte[] data=new byte[checked(w*h*4)];
        b.CopyPixels(data,w*4,0);
        using(var hash=System.Security.Cryptography.SHA256.Create())
            Console.WriteLine("{0},{1},{2},{3},{4},{5}",Path.GetFileName(path),use,w,h,ms,Convert.ToBase64String(hash.ComputeHash(data)));
    }
    [STAThread] static int Main(string[] args) {
        try {
            if(Environment.Version.Major<6){
                Process.Start(new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),@"dotnet\dotnet.exe"),"exec \""+typeof(Viewer).Assembly.Location+"\" "+String.Join(" ",args.Select(x=>"\""+x.Replace("\"","")+"\""))){UseShellExecute=false,CreateNoWindow=true});
                return 0;
            }
            if(args.Length==3 && args[0]=="--file-action"){
                var ext=Path.GetExtension(args[2]).ToLowerInvariant();
                if(!Supported(args[2]) && !IsVideo(args[2]) && ext!=".gif" && ext!=".avif" && ext!=".webp")return 87;
                return LumeraShell.Run(args[1],args[2]);
            }
            if(args.Contains("--worker"))return Serve();
            if(args.Contains("--posters"))return VideoSurface.Posters();
            var decoder=new Decoder();
            if(args.Contains("--check")) { decoder.ReadPhoto(args[1],true);return 0; }
            var dir=Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,@"..\..\我的相册\testmedia"));
            if(args.Contains("--test")){
                var paths=Directory.GetFiles(dir,"*.HEIC").OrderBy(x=>x).ToArray();
                foreach(var path in paths)foreach(bool use in new[]{true,false}){var timer=Stopwatch.StartNew();var b=decoder.ReadPhoto(path,use);PrintResult(path,use,b,timer.ElapsedMilliseconds);}
                decoder.StopWorker();
                return 0;
            }
            string initial=args.Length==0 || args[0]=="--home"?null:args[0]=="0"?dir:args[0];
            System.Windows.Media.RenderOptions.ProcessRenderMode=System.Windows.Interop.RenderMode.Default;
            return new Application().Run(new Viewer(initial));
        } catch(Exception e){if(args.Contains("--test")||args.Contains("--check")){Console.Error.WriteLine(e);return 1;}MessageBox.Show(e.ToString());return 1;}
    }
}
