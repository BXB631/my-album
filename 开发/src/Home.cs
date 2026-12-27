using System;
using System.IO;
using System.Net;
using System.Text;
using System.Diagnostics;
using System.Collections.Generic;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Input;
using System.Runtime.InteropServices;
using System.Windows.Interop;
using System.Windows.Controls;
using System.Windows.Media;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

partial class Viewer {
    WebView2 home;
    Process service;
    DockPanel viewerPanel;
    string origin,sessionToken;
    int homeAction;
    bool closed;
    bool OnHome { get { return home!=null && home.Visibility==Visibility.Visible; } }

    [DllImport("user32.dll")] static extern bool ReleaseCapture();
    [DllImport("user32.dll")] static extern bool GetCursorPos(out System.Drawing.Point pt);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hwnd,int msg,IntPtr wParam,IntPtr lParam);
    void DragHome(){
        const int WM_NCLBUTTONDOWN=0x00A1, HTCAPTION=2;
        System.Drawing.Point p;
        if(GetAsyncKeyState(1)>=0 || !GetCursorPos(out p))return;
        ReleaseCapture();
        PostMessage(new WindowInteropHelper(this).Handle,WM_NCLBUTTONDOWN,
            new IntPtr(HTCAPTION),new IntPtr((p.X&65535)|(p.Y<<16)));
    }

    FileStream profileLease;
    string ReserveProfile(string data){
        for(int slot=1;;slot++){
            var folder=Path.Combine(data,slot==1?"webview":"webview-"+slot);
            Directory.CreateDirectory(folder);
            try{
                // Older builds only hold Chromium's lock.
                string browserLock=Path.Combine(folder,"EBWebView","lockfile");
                if(File.Exists(browserLock)){
                    using(File.Open(browserLock,FileMode.Open,FileAccess.Read,FileShare.None)){}
                }
                profileLease=File.Open(Path.Combine(folder,"lumera.lock"),FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None);
                return folder;
            }catch(IOException ex){
                int code=ex.HResult&65535;
                if(code!=32 && code!=33)throw;
            }
        }
    }
    async void StartHome(Grid shell){
        var message=new TextBlock{Text="正在打开图库…",Foreground=Brushes.LightGray,
            HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Center,
            TextWrapping=TextWrapping.Wrap,MaxWidth=640};
        shell.Children.Add(message);
        try{
            string dir=AppDomain.CurrentDomain.BaseDirectory;
            string data=Path.Combine(dir,"data");
#if SETTINGS_TEST
            data=Path.GetFullPath(@"bench\settings-sandbox\data");
#endif
            Directory.CreateDirectory(data);
            string secret=Guid.NewGuid().ToString("N");
            var icon=Path.Combine(dir,@"gallery\assets\icon.ico");
            if(File.Exists(icon))Icon=System.Windows.Media.Imaging.BitmapFrame.Create(new Uri(icon));
            var config=new ProcessStartInfo(Path.Combine(dir,@"runtime\node.exe"),@"gallery\desktop.js"){
                WorkingDirectory=dir,UseShellExecute=false,CreateNoWindow=true,
                RedirectStandardOutput=true,RedirectStandardInput=true,RedirectStandardError=true
            };
            var env=config.EnvironmentVariables;
            env["ALBUM3_TOKEN"]=secret;
            env["ALBUM3_VIEWER"]=typeof(Viewer).Assembly.Location;
            env["ALBUM3_DOTNET"]=Process.GetCurrentProcess().MainModule.FileName;
            env["MY_ALBUM_DATA_DIR"]=data;
            env["MY_ALBUM_CACHE_DIR"]=GalleryCache();
            env["MY_ALBUM_DEFAULT_PHOTOS"]=Path.GetFullPath(Path.Combine(dir,@"..\..\我的相册\testmedia\202607"));
            service=Process.Start(config);
            string error=null;
            service.ErrorDataReceived+=(s,e)=>{if(error==null)error=e.Data;};
            service.BeginErrorReadLine();
            var started=service.StandardOutput.ReadLineAsync();
            if(await Task.WhenAny(started,Task.Delay(15000))!=started)throw new IOException("相册服务启动超时");
            var line=await started;
            if(closed)return;
            if(line==null || !line.StartsWith("READY "))throw new IOException(error??"相册服务启动失败");

            DrainOutput(service.StandardOutput);
            int port=int.Parse(line.Substring(6));
            origin="http://127.0.0.1:"+port;
            sessionToken=secret;
            home=new WebView2{DefaultBackgroundColor=System.Drawing.Color.Black,
                CreationProperties=new CoreWebView2CreationProperties{UserDataFolder=ReserveProfile(data)}};
            ResizeFrame();
            shell.Children.Add(home);
            var init=home.EnsureCoreWebView2Async();
            if(await Task.WhenAny(init,Task.Delay(20000))!=init)throw new TimeoutException("图库界面启动超时");
            await init;
            if(closed)return;
            var core=home.CoreWebView2;
            core.AddWebResourceRequestedFilter(origin+"/*",CoreWebView2WebResourceContext.All);
            core.WebResourceRequested+=(s,e)=>{
                if(e.Request.Uri.StartsWith(origin+"/",StringComparison.Ordinal))
                    e.Request.Headers.SetHeader("X-Album-Session",secret);
            };
            core.Settings.IsNonClientRegionSupportEnabled=false;
            await core.AddScriptToExecuteOnDocumentCreatedAsync("window.lumeraFrame=2;");
            if(closed)return;
            core.Settings.AreDefaultContextMenusEnabled=false;
            core.Settings.IsStatusBarEnabled=false;
            core.Settings.IsZoomControlEnabled=false;
            core.NavigationStarting+=(s,e)=>{if(!e.Uri.StartsWith(origin+"/",StringComparison.Ordinal))e.Cancel=true;};
            core.NewWindowRequested+=(s,e)=>{
                e.Handled=true;
                if(e.Uri.StartsWith(origin+"/",StringComparison.Ordinal))core.Navigate(e.Uri);
            };
            core.WebMessageReceived+=(s,e)=>{
                if(!OnHome || !e.Source.StartsWith(origin+"/",StringComparison.Ordinal))return;
                var msg=e.TryGetWebMessageAsString();
                if(msg=="window:min")WindowState=WindowState.Minimized;
                else if(msg=="window:drag" && !fullscreen)DragHome();
                else if(msg=="window:fullscreen" || (msg=="window:exit-fullscreen" && fullscreen))FullScreen();
                else if(msg=="window:max")Maximize();
                else if(msg=="window:close")Close();
                else if(msg=="window:state")ResizeFrame();
                else if(msg=="cache:size" || msg=="cache:clear")BrowserCache(msg=="cache:clear");
                else if(msg!=null && msg.StartsWith("theme:"))ApplyPalette(msg.Substring(6));
                else if(msg!=null && msg.StartsWith("file:"))GalleryFileAction(msg);
                else if(msg!=null && msg.StartsWith("view:"))OpenFromHome(msg);
            };
            core.Navigate(origin+"/");
            home.Focus();
            shell.Children.Remove(message);
        }catch(Exception e){
            if(closed)return;
            if(home!=null)home.Visibility=Visibility.Collapsed;
            message.Text="图库打开失败。"+e.Message;
            shell.Children.Add(CaptionButtons());
        }
    }

    static async void DrainOutput(StreamReader output){
        try{while(await output.ReadLineAsync().ConfigureAwait(false)!=null){}}
        catch(IOException){}catch(ObjectDisposedException){}
    }
    static string DecodePath(string id){
        string b=id.Replace('-','+').Replace('_','/');
        return Encoding.UTF8.GetString(Convert.FromBase64String(b.PadRight((b.Length+3)/4*4,'=')));
    }
    internal static string GalleryCache(){
#if SETTINGS_TEST
        return Path.GetFullPath(@"bench\settings-sandbox\gallery");
#else
        return Path.Combine(AppDomain.CurrentDomain.BaseDirectory,@"cache\gallery");
#endif
    }
    [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItemImageFactory {
        [PreserveSig] int GetImage(System.Drawing.Size size,uint flags,out IntPtr image);
    }
    [DllImport("shell32.dll",CharSet=CharSet.Unicode,ExactSpelling=true)]
    static extern int SHCreateItemFromParsingName(string file,IntPtr context,ref Guid iid,
        [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory factory);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr obj);
    static System.Windows.Media.Imaging.BitmapSource WindowsPreview(string file,bool cacheOnly=true){
        const uint ThumbnailOnly=0x08, InCacheOnly=0x10;
        IShellItemImageFactory factory=null;
        IntPtr bmp=IntPtr.Zero;
        try{
            var iid=typeof(IShellItemImageFactory).GUID;
            if(SHCreateItemFromParsingName(file,IntPtr.Zero,ref iid,out factory)<0)return null;
            if(factory.GetImage(new System.Drawing.Size(cacheOnly?512:160,cacheOnly?512:160),cacheOnly?ThumbnailOnly|InCacheOnly:ThumbnailOnly,out bmp)<0 || bmp==IntPtr.Zero)return null;
            var src=Imaging.CreateBitmapSourceFromHBitmap(bmp,IntPtr.Zero,Int32Rect.Empty,
                System.Windows.Media.Imaging.BitmapSizeOptions.FromEmptyOptions());
            if(cacheOnly && Math.Max(src.PixelWidth,src.PixelHeight)<256)return null;
            var image=new System.Windows.Media.Imaging.FormatConvertedBitmap(src,PixelFormats.Bgra32,null,0);
            image.Freeze();
            return image;
        }catch(Exception){return null;}
        finally{
            if(bmp!=IntPtr.Zero)DeleteObject(bmp);
            if(factory!=null)Marshal.ReleaseComObject(factory);
        }
    }
    static System.Windows.Media.Imaging.BitmapSource ReadCachedThumb(string name,int width=0){
        if(String.IsNullOrEmpty(name) || !System.Text.RegularExpressions.Regex.IsMatch(name,@"^[0-9a-f]{40}\.jpg$"))return null;
        try{
            var path=Path.Combine(GalleryCache(),"thumbnails",name);
            using(var file=File.OpenRead(path)){
                var image=new System.Windows.Media.Imaging.BitmapImage();
                image.BeginInit();if(width>0)image.DecodePixelWidth=width;
                image.CacheOption=System.Windows.Media.Imaging.BitmapCacheOption.OnLoad;
                image.StreamSource=file;
                image.EndInit();
                image.Freeze();
                return image;
            }
        }catch(Exception){return null;}
    }
    async Task<System.Windows.Media.Imaging.BitmapSource> OpeningPreview(string path,string name,int action,Task original){
        var cached=await Task.Run(()=>ReadCachedThumb(name));
        if(cached!=null || original==null || original.IsCompleted || closed || action!=homeAction)return cached;
        await smallGate.WaitAsync();
        try{
            if(original.IsCompleted || closed || action!=homeAction)return null;
            return await Task.Run(()=>smallDecoder.ReadPhoto(path,true));
        }catch(Exception){return null;}
        finally{smallGate.Release();}
    }
    async void OpenFromHome(string msg){
        int action=++homeAction;
        try{
            var parts=msg.Split(':');
            if(parts.Length!=3)return;
            var list=await ReadPage("filter="+Uri.EscapeDataString(Uri.UnescapeDataString(parts[1]))+"&id="+Uri.EscapeDataString(parts[2]));
            if(closed || action!=homeAction || !OnHome)return;
            folderVersion++;
            var selectedPath=list.items[list.selected-list.start];
            string keepKey=IsVideo(selectedPath)?null:PhotoKey(selectedPath,true);
            foreach(var e in recent.ToArray()){
                if(e.key!=keepKey)Evict(e);
                else e.position=list.selected;
            }
            inLibrary=true;
            ResetPages();InstallPage(list);index=list.selected;direction=1;managed=true;
            var path=FileAt(index);
            var name=ThumbAt(index);
            bool videoItem=IsVideo(path);
            var original=videoItem?null:GetPhoto(index,managed,true);
            if(original==null || original.Status!=TaskStatus.RanToCompletion){
                var thumb=OpeningPreview(path,name,action,original);
                if(original==null)await thumb;
                else{
                    // Keep the gallery visible until this photo has pixels, even after cache eviction.
                    await Task.WhenAny(original,thumb);
                    if(!original.IsCompleted && thumb.Result==null && action==homeAction && !closed)
                        await Task.WhenAny(original);
                }
                if(closed || action!=homeAction || !OnHome)return;
                if(thumb.IsCompleted && thumb.Result!=null && (original==null || original.Status!=TaskStatus.RanToCompletion)){
                    ResetScale();showingSmall=true;displayed=path;
                    photo.Visibility=Visibility.Visible;photo.Source=thumb.Result;
                }
            }
            home.Visibility=Visibility.Collapsed;
            viewerPanel.Visibility=Visibility.Visible;
            Keyboard.Focus(viewerPanel);
            if(showingSmall)LayoutPhoto();
            SetCounter();Load(0);
        }catch(Exception e){if(!closed && action==homeAction)MessageBox.Show(this,e.Message,"无法打开");}
    }
    void BackToHome(){
        if(home==null){Close();return;}
        if(OnHome)return;
        EndZoom();DismissEdges();HideDetails();inLibrary=false;
        request++;folderVersion++;homeAction++;
        StopVideo();StopLive();movie=null;ahead.Clear();
        UpdateBudget();
        foreach(var e in recent.ToArray()){
            if(e.key!=currentKey || e.task.Status!=TaskStatus.RanToCompletion ||
               e.bytes>128*MiB || budget<448*MiB)Evict(e);
        }
        ResetPages();files=new string[0];pairs=new Dictionary<string,string>();pairCache.Clear();
        photo.Source=null;displayed=null;showingSmall=false;info.Text="";
        viewerPanel.Visibility=Visibility.Collapsed;home.Visibility=Visibility.Visible;
        home.Focus();
        idleTimer.Stop();idleTimer.Start();
    }
    void CloseHome(){
        closed=true;
        if(home!=null)home.Dispose();
        if(profileLease!=null)profileLease.Dispose();
        if(service!=null){
            try{service.StandardInput.Close();}catch(IOException){}
            service.Dispose();
        }
    }
}
