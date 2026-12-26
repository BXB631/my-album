using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Threading.Tasks;
using System.Windows.Media;
using System.Windows.Media.Imaging;
partial class Viewer{
    [DllImport("user32.dll")]static extern bool PrintWindow(IntPtr hwnd, IntPtr hdc, int flags);
    void Note(string value){File.AppendAllText("bench/design.log",value+Environment.NewLine);}
    async Task Snap(string name){
        await Task.Delay(450);
        var dpi=PresentationSource.FromVisual(this).CompositionTarget.TransformToDevice;
        Note(name+" "+ActualWidth+" "+ActualHeight+" "+Title+" "+info.Text);
        using(var b=new System.Drawing.Bitmap((int)(ActualWidth*dpi.M11),(int)(ActualHeight*dpi.M22))){
            using(var g=System.Drawing.Graphics.FromImage(b)){
                var dc=g.GetHdc();PrintWindow(new WindowInteropHelper(this).Handle,dc,2);g.ReleaseHdc(dc);
            }
            b.Save(@"bench\"+name+".png",System.Drawing.Imaging.ImageFormat.Png);
        }
        if(OnHome)using(var file=File.Create(@"bench\"+name+"-web.png"))await home.CoreWebView2.CapturePreviewAsync(Microsoft.Web.WebView2.Core.CoreWebView2CapturePreviewImageFormat.Png,file);
    }
    async Task CheckRoundedFrame(){
        var background=new Window{
            WindowStyle=WindowStyle.None,ShowInTaskbar=false,ShowActivated=false,ResizeMode=ResizeMode.NoResize,
            Left=Left-12,Top=Top-12,Width=ActualWidth+24,Height=ActualHeight+24,Background=Brushes.SlateGray
        };
        Topmost=true; background.Show();Activate();
        try{
            await Task.Delay(550);
            var tl=PointToScreen(new Point(0,0));
            var br=PointToScreen(new Point(ActualWidth,ActualHeight));
            using(var b=new System.Drawing.Bitmap((int)(br.X-tl.X)+16,(int)(br.Y-tl.Y)+16)){
                using(var g=System.Drawing.Graphics.FromImage(b)){
                    g.CopyFromScreen((int)tl.X-8,(int)tl.Y-8,0,0,b.Size);
                }
                b.Save(@"bench\design-rounded.png",System.Drawing.Imaging.ImageFormat.Png);
            }
        }finally{background.Close();Topmost=false;}
    }
    [DllImport("user32.dll")]static extern bool SetCursorPos(int x,int y);
    [DllImport("user32.dll")]static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]static extern void mouse_event(uint flags,uint dx,uint dy,uint data,UIntPtr extra);
    async Task CheckMove(int x,int y){
        if(Environment.GetEnvironmentVariable("LUMERA_TEST_DRAG")!="1")return;
        var hwnd=new WindowInteropHelper(this).Handle;
        if(GetForegroundWindow()!=hwnd || GetAsyncKeyState(1)<0){Note("skipped drag");return;}
        System.Drawing.Point mouse;
        GetCursorPos(out mouse);
        var p=PointToScreen(new Point(x,y));
        double oldX=Left,oldY=Top;
        SetCursorPos((int)p.X,(int)p.Y);await Task.Delay(95);
        System.Drawing.Point check;
        if(GetForegroundWindow()!=hwnd || !GetCursorPos(out check) || Math.Abs(check.X-p.X)>2 || Math.Abs(check.Y-p.Y)>2 || GetAsyncKeyState(1)<0)return;
        mouse_event(2,0,0,0,UIntPtr.Zero);
        try{
            await Task.Delay(65);
            for(int i=1;i<=10;i++){
                SetCursorPos((int)p.X+i*6,(int)p.Y+i*4);
                await Task.Delay(28);
            }
        }finally{mouse_event(4,0,0,0,UIntPtr.Zero);}
        await Task.Delay(100);
        SetCursorPos(mouse.X,mouse.Y);
        Note("drag "+x+"/"+y+" delta "+(Left-oldX)+","+(Top-oldY));
        Left=oldX;Top=oldY;
        await Task.Delay(150);
    }
    async Task CheckOrder(){
        var result=await home.ExecuteScriptAsync(@"(() => {
            const button = document.querySelector('#order');
            const desc = localStorage.getItem('lumera.order') === 'desc';
            const color = getComputedStyle(button).color;
            const valid = !button.hasAttribute('title') && button.getAttribute('aria-pressed') === String(desc)
              && color === (desc ? 'rgb(201, 172, 132)' : 'rgb(188, 188, 192)');
            return [valid, desc, color, document.querySelector('.day-date')?.textContent];
        })()");
        Note("sort "+result);
        if(!result.StartsWith("[true,"))throw new Exception("sort button");
    }
    async void CheckDesign(){
        File.WriteAllText("bench/design.log","start\n");
        try{
            for(int i=0;i<60;i++){
                await Task.Delay(250);
                if(home!=null && home.CoreWebView2!=null && await home.ExecuteScriptAsync("document.querySelectorAll('.media-card.is-loaded').length>12")=="true")break;
            }
            if(home==null || home.CoreWebView2==null)throw new Exception("WebView2 not initialized");
            await Snap("design-home");
            await CheckOrder();
            await CheckMove(1210,12);
            await CheckMove(510,25);
            await CheckMove(1210,12);
            await CheckMove(90,32);
            await home.ExecuteScriptAsync("document.querySelector('[data-kind=video]').click()");
            for(int i=0;i<50;i++){
                await Task.Delay(120);
                if(await home.ExecuteScriptAsync("document.querySelectorAll('.has-poster .video-label:not([hidden])').length>=10")=="true")break;
            }
            Note(await home.ExecuteScriptAsync("[document.querySelectorAll('.is-video').length,document.querySelectorAll('.video-label:not([hidden])').length,document.querySelectorAll('.play-button').length,document.querySelector('.day-date')?.textContent]"));
            await home.ExecuteScriptAsync("document.querySelector('#order').click()");
            await Task.Delay(650);
            await CheckOrder();
            await home.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", "{\"type\":\"mouseMoved\",\"x\":1264,\"y\":33}");
            await Snap("design-video-grid");
            await home.ExecuteScriptAsync("document.querySelector('#order').click()");
            await Task.Delay(250);
            await CheckOrder();
            await home.ExecuteScriptAsync("document.querySelector('[data-kind=all]').click()");
            await Task.Delay(500);
            Note(await home.ExecuteScriptAsync("[document.querySelectorAll('.window-buttons button').length,summary.textContent]"));
            await home.ExecuteScriptAsync("document.querySelector('.window-buttons button:nth-child(2)').click()");
            await Snap("design-max");
            if(WindowState==WindowState.Maximized)Maximize();
            await Task.Delay(300);
            await home.ExecuteScriptAsync("document.querySelector('[data-stream-index=\"10\"]').click()");
            for(int i=0;i<60 && (displayed==null || OnHome);i++)await Task.Delay(250);
            if(OnHome || displayed==null)throw new Exception("not open");
            await Snap("design-viewer");
            await CheckMove(550,25);
            var pt=new Point(stage.ActualWidth*.6,stage.ActualHeight*.6);
            DoubleTap(pt);await Task.Delay(340);Note("zoom "+zoom+" "+dx+" "+dy);
            if(!actual || Math.Abs(PixelFit((BitmapSource)photo.Source)*zoom-1)>.001)throw new Exception("zoom");
            await Snap("design-zoom");
            if(stage.InputHitTest(new Point(stage.ActualWidth-3,stage.ActualHeight-3))!=photo)throw new Exception("zoom clipped");
            Fit();ToggleDetails();await Task.Delay(800);
            Note("rows "+rows.Children.Count);
            await Snap("design-panel");
            HideDetails();
            var orig=displayed;Load(1);
            for(int i=0;i<40 && displayed==orig;i++)await Task.Delay(200);
            Note("next "+Path.GetFileName(displayed));
            BackToHome();
            await Task.Delay(200);
            Width=700;Height=510;await Snap("design-small");
        }catch(Exception e){Note(e.ToString());}
        finally{Note("done");Close();}
    }
}
