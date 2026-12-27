using System;
using System.Threading.Tasks;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Input;
using System.Windows.Interop;

partial class Viewer {
    [StructLayout(LayoutKind.Sequential)] struct Box {
        public int x,y,r,b;
        public override string ToString(){return x+","+y+"-"+r+","+b;}
    }
    [DllImport("user32.dll")]static extern bool GetWindowRect(IntPtr h, out Box rect);
    [DllImport("user32.dll")]static extern bool IsZoomed(IntPtr h);
    [DllImport("user32.dll")]static extern IntPtr FindWindow(string cls,string title);
    [DllImport("user32.dll")]static extern IntPtr GetForegroundWindow();
    async Task CheckBar(string label){
        await Task.Delay(440);
        var hwnd=new WindowInteropHelper(this).Handle;
        Box main,taskbar;
        GetWindowRect(hwnd,out main);
        GetWindowRect(FindWindow("Shell_TrayWnd",null),out taskbar);
        string sample="";
        Expect(Title=="拾光 · Lumera","stable title "+label);
        if(taskbar.r-taskbar.x>900 && taskbar.b-taskbar.y>8){
            using(var bitmap=new System.Drawing.Bitmap(360,1)){
                using(var g=System.Drawing.Graphics.FromImage(bitmap))
                    g.CopyFromScreen((taskbar.x+taskbar.r)/2-180,(taskbar.y+taskbar.b)/2,0,0,bitmap.Size);
                long light=0;
                for(int j=0;j<bitmap.Width;j++){
                    var c=bitmap.GetPixel(j,0);light+=c.R+c.G+c.B;
                }
                sample=" brightness="+light/(3*bitmap.Width);
            }
        }
        int cloak;DwmGetWindowAttribute(hwnd,14,out cloak,4);
        LogPref(label+" style="+GetWindowLong(hwnd,-16).ToString("X")+"/"+GetWindowLong(hwnd,-20).ToString("X")+" cloak="+cloak+" "+WindowState+" zoomed="+IsZoomed(hwnd)+" fg="+(hwnd==GetForegroundWindow())+" main="+main+" taskbar="+taskbar+sample);
    }
    void NativeF11(){
        var e=new KeyEventArgs(Keyboard.PrimaryDevice,PresentationSource.FromVisual(this),Environment.TickCount,Key.F11){RoutedEvent=Keyboard.PreviewKeyDownEvent};
        RaiseEvent(e);
        Expect(e.Handled,"F11 handled");
    }
    async Task WebKey(string key,int code){
        foreach(var type in new[]{"keyDown","keyUp"}){
            await home.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchKeyEvent",
                "{\"type\":\""+type+"\",\"key\":\""+key+"\",\"code\":\""+key+"\",\"windowsVirtualKeyCode\":"+code+"}");
        }
        await Task.Delay(370);
    }
    void BoundsCheck(bool full){
        var source=(HwndSource)PresentationSource.FromVisual(this);
        var display=new DisplayInfo{size=Marshal.SizeOf(typeof(DisplayInfo))};
        if(!MonitorInfo(MonitorFromWindow(source.Handle,2),ref display))throw new Exception("monitor");
        var area=full?display.monitor:display.work;
        FrameworkElement view=OnHome?(FrameworkElement)home:viewerPanel;
        var a=view.PointToScreen(new Point());
        var b=view.PointToScreen(new Point(view.ActualWidth,view.ActualHeight));
        LogPref("visible "+a+" -> "+b+" / "+area.left+","+area.top+"-"+area.right+","+area.bottom+" fullscreen="+fullscreen);
        Expect(fullscreen==full && Math.Abs(a.X-area.left)<1.5 && Math.Abs(a.Y-area.top)<1.5 &&
            Math.Abs(b.X-area.right)<1.5 && Math.Abs(b.Y-area.bottom)<1.5,full?"monitor fit":"work area fit");
    }
    async Task ScrollTrack(string where){
        int top=int.Parse(await home.ExecuteScriptAsync("Math.round(document.querySelector('.tools').getBoundingClientRect().bottom*devicePixelRatio)"));
        int bottom=int.Parse(await home.ExecuteScriptAsync("Math.round(document.querySelector('.status').getBoundingClientRect().top*devicePixelRatio)"));
        await Js("scrollTo(0,"+where+")");
        await Task.Delay(380);
        using(var png=new System.IO.MemoryStream()){
            await home.CoreWebView2.CapturePreviewAsync(Microsoft.Web.WebView2.Core.CoreWebView2CapturePreviewImageFormat.Png,png);
            png.Position=0;
            using(var bitmap=new System.Drawing.Bitmap(png)){
                int x=bitmap.Width-(int)Math.Round(5*bitmap.Width/home.ActualWidth);
                int first=-1,last=-1;
                for(int y=0;y<bitmap.Height;y++){
                    int r=bitmap.GetPixel(x,y).R;
                    if(r>62){if(first==-1)first=y;last=y;}
                }
                LogPref("thumb y="+first+".."+last+" full="+bitmap.Height);
                Expect(first>=top && last<bottom && last>first,"scrollbar within list");
            }
        }
    }
    [DllImport("user32.dll")]static extern int GetWindowLong(IntPtr hwnd,int index);
    [DllImport("dwmapi.dll")]static extern int DwmGetWindowAttribute(IntPtr hwnd,int index,out int value,int size);
    async Task CheckWindow(){
        muted=true;
        await CheckBar("normal");
        WindowState=WindowState.Maximized;
        await CheckBar("gallery");BoundsCheck(false);
        await Js("[innerWidth,document.documentElement.clientWidth,innerHeight,devicePixelRatio]");
        await WaitJs("document.documentElement.scrollHeight>innerHeight && innerWidth>document.documentElement.clientWidth");
        await ScrollTrack("0");
        await ScrollTrack("document.documentElement.scrollHeight/2");
        await ScrollTrack("document.documentElement.scrollHeight");
        await Js("scrollTo(0,0)");
        await CheckBar("after-scroll");
        await EnterSample(620);await Settled(620);
        await CheckBar("first-open");
        Load(1);await Settled(621);await CheckBar("next");
        Load(-1);await Settled(620);await CheckBar("previous");
        BackToHome();await CheckBar("first-back");
        await WebKey("F11",122);BoundsCheck(true);
        await WebKey("Escape",27);BoundsCheck(false);
        await WebKey("F11",122);BoundsCheck(true);
        await EnterSample(620);await Settled(620);
        await Task.Delay(370);BoundsCheck(true);
        BackToHome();await Task.Delay(370);
        Expect(OnHome,"back to gallery in fullscreen");
        BoundsCheck(true);
        await WebKey("F11",122);BoundsCheck(false);
        await EnterSample(620);await Settled(620);
        edgeWatch.Stop();upper.Hide(true);lower.Hide(true);
        await CheckBar("still");BoundsCheck(false);
        await Task.Delay(800);await CheckBar("settled");
        CheckEdges(new Point(500,viewerPanel.ActualHeight-35));await CheckBar("film");
        Expect(lower.IsOpen && lower.bar.Parent==edgeLayer,"film inside main window");
        lower.Hide(true);CheckEdges(new Point(500,18));await CheckBar("top");
        Expect(upper.IsOpen && upper.bar.Parent==edgeLayer,"top inside main window");
        upper.Hide(true);await CheckBar("clean");
        NativeF11();await Task.Delay(450);BoundsCheck(true);
        NativeF11();await Task.Delay(450);BoundsCheck(false);
        CheckEdges(new Point(540,viewerPanel.ActualHeight-30));
        await WaitView(()=>movie!=null,"live");ToggleLive();
        await WaitView(()=>photo.Opacity==0,"live play");
        Expect(lower.IsOpen && lower.bar.Parent!=edgeLayer,"lift film above live");
        StopLive();
        Expect(lower.bar.Parent==edgeLayer,"film back in main window");
        await EnterSample(81);await Settled(81);await CheckBar("video");
        NativeF11();await Task.Delay(400);BoundsCheck(true);
        EscapeKey();await Task.Delay(400);BoundsCheck(false);
        Expect(opened && !OnHome,"video stays open");
        BackToHome();await CheckBar("back");
        BoundsCheck(false);
        WindowState=WindowState.Normal;await Task.Delay(380);
        var w=ActualWidth;var h=ActualHeight;
        await WebKey("F11",122);BoundsCheck(true);
        await WebKey("F11",122);
        Expect(!fullscreen && WindowState==WindowState.Normal && Math.Abs(ActualWidth-w)<1 && Math.Abs(ActualHeight-h)<1,"restore normal");
        LogPref("window done");
    }
}
