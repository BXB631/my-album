using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Input;
using System.Windows.Controls;
partial class Viewer {
    void Expect(bool ok,string label){
        if(!ok)throw new Exception(label);
        LogPref("PASS "+label);
    }
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern bool PrintWindow(IntPtr hwnd,IntPtr dc,int flags);
    void CaptureView(string name){
        LogPref(name+" viewport="+viewerPanel.RenderSize+" stage="+stage.RenderSize+" image="+photo.RenderSize+" offset="+Canvas.GetLeft(photo)+","+Canvas.GetTop(photo)+" bounds="+VisualTreeHelper.GetDescendantBounds(viewerPanel));
        if(name=="landscape"){
            var dpi=PresentationSource.FromVisual(this).CompositionTarget.TransformToDevice;
            using(var capture=new System.Drawing.Bitmap((int)(ActualWidth*dpi.M11),(int)(ActualHeight*dpi.M22))){
                using(var g=System.Drawing.Graphics.FromImage(capture)){
                    var dc=g.GetHdc();PrintWindow(new System.Windows.Interop.WindowInteropHelper(this).Handle,dc,2);g.ReleaseHdc(dc);
                }
                using(var thumb=new System.Drawing.Bitmap(capture,1060,740))thumb.Save("bench/viewer-window.png",System.Drawing.Imaging.ImageFormat.Png);
            }
        }
        var visual=new DrawingVisual();
        using(var dc=visual.RenderOpen()){

            foreach(var edge in new[]{upper,lower})if(edge.IsOpen){
                var start=viewerPanel.PointFromScreen(edge.bar.PointToScreen(new Point()));
                LogPref("overlay "+start+" "+edge.bar.RenderSize);
                dc.DrawRectangle(new VisualBrush(edge.bar),null,new Rect(start,edge.bar.RenderSize));
            }
        }
        var b=new RenderTargetBitmap((int)viewerPanel.ActualWidth,(int)viewerPanel.ActualHeight,96,96,PixelFormats.Pbgra32);
        b.Render(viewerPanel);b.Render(visual);
        var enc=new PngBitmapEncoder();
        enc.Frames.Add(BitmapFrame.Create(b));
        using(var file=File.Create("bench/viewer-"+name+".png"))enc.Save(file);
    }
    void Wheel(UIElement element,int delta){
        var e=new MouseWheelEventArgs(Mouse.PrimaryDevice,Environment.TickCount,delta){RoutedEvent=Mouse.MouseWheelEvent};
        element.RaiseEvent(e);Expect(e.Handled,"wheel consumed");
    }
    void EscapeKey(){
        var e=new KeyEventArgs(Keyboard.PrimaryDevice,PresentationSource.FromVisual(this),Environment.TickCount,Key.Escape){RoutedEvent=Keyboard.PreviewKeyDownEvent};
        RaiseEvent(e);
    }
    async Task CheckFileMenus(){
        await WaitJs("!!document.querySelector('.media-card.is-loaded')");
        await Js(@"window.testCard=[...gallery.querySelectorAll('.media-card.is-loaded')].find(c=>c.getBoundingClientRect().top>65);
            window.launches=[];window.oldLaunch=desktopFileAction;
            desktopFileAction=(item,action)=>launches.push(action)");
        await WaitJs("!!testCard && !gallery.querySelector('.media-card[title]')");
        var xy=await home.ExecuteScriptAsync(@"(()=>{const r=testCard.getBoundingClientRect();
            return {x:r.left+24,y:r.top+24,button:'right',clickCount:1}})()");
        foreach(var type in new[]{"mousePressed","mouseReleased"})
            await home.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent","{\"type\":\""+type+"\","+xy.Substring(1));
        await WaitJs("!fileMenu.hidden && fileMenuName.textContent===testCard.dataset.filename");
        await Js("fileMenu.querySelector('[data-action=reveal]').click()");
        await WaitJs("fileMenu.hidden && launches[0]==='reveal'");
        await Js("testCard.dispatchEvent(new MouseEvent('contextmenu',{clientX:innerWidth-2,clientY:innerHeight-2}))");
        await WaitJs("fileMenu.getBoundingClientRect().right<=innerWidth && fileMenu.getBoundingClientRect().bottom<=innerHeight");
        await Js("fileMenu.querySelector('[data-action=system]').click()");
        await WaitJs("fileMenu.hidden && launches[1]==='system'");
        await Js("desktopFileAction=oldLaunch");
        LogPref("PASS thumbnail context menu");
        await EnterSample(620);await Settled(620);
        using(var client=Client()){
            var resolved=await client.DownloadStringTaskAsync(origin+"/api/desktop/file?id="+MediaId(displayed));
            Expect(resolved==displayed,"gallery resolves the original file");
        }
        CheckEdges(new Point(450,20));await Task.Delay(300);
        more.IsOpen=true;await Task.Delay(350);
        var box=(Border)more.Child;
        var buttons=((StackPanel)box.Child).Children.OfType<Button>().ToList();
        Expect(buttons.All(b=>!b.FontFamily.Source.Contains("MDL2")),"popup text font");
        var bitmap=new RenderTargetBitmap((int)box.ActualWidth*2,(int)box.ActualHeight*2,192,192,PixelFormats.Pbgra32);
        bitmap.Render(box);
        var encoder=new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(bitmap));
        using(var file=File.Create("bench/file-menu.png"))encoder.Save(file);
        EscapeKey();Expect(!more.IsOpen,"popup dismissal");
        Expect(buttons.Count==7,"seven menu commands");
        Wheel(stage,120);Zoom();
        Expect(actual && Math.Abs(zoom*PixelFit((BitmapSource)photo.Source)-1)<.001,"wheel to 100 percent");
        Zoom();Expect(!actual && zoom==1 && !CanPan,"return to fit");
        ToggleFilm();Expect(film.Visibility==Visibility.Collapsed,"film hidden");
        ToggleFilm();Expect(film.Visibility==Visibility.Visible,"film restored");
        Toggle();await WaitView(()=>!shownManaged,"unmanaged");
        Toggle();await WaitView(()=>shownManaged,"managed");
        LogPref("PASS color management");
    }
    async Task CheckInteraction(){
        muted=true;
        var mid=new Point(530,362);var high=new Point(450,21);var low=new Point(530,710);
        await EnterSample(620);await Settled(620);
        edgeWatch.Stop();upper.Hide(true);lower.Hide(true);
        CheckEdges(mid);
        Expect(!upper.visible && !lower.visible && stage.ActualHeight==viewerPanel.ActualHeight,"clean canvas");
        CheckEdges(high);await Task.Delay(350);
        Expect(upper.IsOpen && !lower.IsOpen,"top only");
        CaptureView("top");
        more.IsOpen=true;CheckEdges(mid);await Task.Delay(1750);
        Expect(more.IsOpen && upper.IsOpen,"menu stays open");
        EscapeKey();Expect(!more.IsOpen,"dismiss menu");
        CheckEdges(mid);await Task.Delay(1820);
        Expect(!upper.IsOpen,"fade away");
        CheckEdges(low);await Task.Delay(240);
        Expect(!upper.visible && lower.IsOpen,"film only");
        await WaitView(()=>filmJobs==0 && frames.Count>12,"thumbnails");
        LogPref("film "+frames.Count+" ready "+frames.Values.Count(f=>f.pixels!=null));
        Expect(frames.All(pair=>pair.Value.path==FileAt(pair.Key) && pair.Value.pixels!=null) && frames[index].tile.Width>23,"selected and no stale tiles");
        CaptureView("film");
        await Task.Delay(1650);Expect(lower.visible,"hover holds film");
        CheckEdges(high);await Task.Delay(320);CaptureView("both");
        CheckEdges(low);
        Wheel(film,-120);Expect(index==621 && zoom==1,"film next");
        await Settled(621);
        ToggleFilm();Expect(!lower.IsOpen,"disable");
        ToggleFilm();Expect(lower.IsOpen,"restore");
        lower.Hide(true);upper.Hide(true);
        Wheel(stage,120);Expect(index==621 && zoom>1,"photo wheel");
        Fit();var p=new Point(stage.ActualWidth/2+20,stage.ActualHeight/2+25);
        DoubleTap(p);await Task.Delay(410);
        Expect(actual && Math.Abs(zoom*PixelFit((BitmapSource)photo.Source)-1)<.001,"1:1 at current DPI");
        anchor=p;Pan(new Point(p.X+81,p.Y+108));
        double x=dx,y=dy,z=zoom;
        Expect(CanPan && x!=0 && y!=0,"pan");
        if(stage.CaptureMouse()){
            CheckEdges(high);CheckEdges(low);
            Expect(!upper.visible && !lower.visible,"pan ignores edges");
            stage.ReleaseMouseCapture();
        }
        LogPref("before panel "+dx+" "+dy+" "+zoom);
        ShowDetails();await Task.Delay(540);CaptureView("info");
        EscapeKey();await Task.Delay(150);
        LogPref("after panel "+dx+" "+dy+" "+zoom);
        Expect(!DetailsOpen && dx==x && dy==y && zoom==z,"restore");
        DoubleTap(p);await Task.Delay(410);
        Expect(zoom==1 && !CanPan,"fit");
        FullScreen();ShowDetails();await Task.Delay(230);
        LogPref("full-screen "+viewerPanel.RenderSize);
        EscapeKey();Expect(!DetailsOpen && fullscreen,"details escape");
        EscapeKey();Expect(!fullscreen && !OnHome,"full screen escape");
        await Task.Delay(300);edgeWatch.Stop();
        CheckEdges(low);await Task.Delay(180);
        downIndex=index;downX=800;Scrub(550);Expect(index==631,"scrub 10");
        Scrub(240);await Settled(643);scrubbing=false;
        for(int i=0;i<32;i++){Load(1);await Task.Delay(36);}
        await Settled(675);
        CheckEdges(low);await Task.Delay(320);
        await WaitView(()=>filmJobs==0,"crossing");
        Expect(frames.ContainsKey(675) && frames.Values.All(f=>f.path==FileAt(f.position)),"cross-page");
        await EnterSample(85);await Settled(85);edgeWatch.Stop();
        CheckEdges(low);await Task.Delay(250);await WaitView(()=>filmJobs==0,"landscape film");
        CaptureView("landscape");
        await EnterSample(81);await Settled(81);edgeWatch.Stop();
        CheckEdges(low);await Task.Delay(400);
        Expect(HasTransport && lower.IsOpen && controls.IsVisible && film.IsVisible,"video controls");
        LogPref("transport "+controls.RenderSize+" "+film.RenderSize+" "+lower.bar.PointToScreen(new Point()));
        ToggleVideo();Expect(paused,"pause");Wheel(film,-120);await Settled(82);
        Expect(!HasTransport && !CanPan,"photo after video");
        EscapeKey();Expect(OnHome && !upper.IsOpen && !lower.IsOpen && frames.Count==0,"gallery return");
        await EnterSample(0);await Settled(0);edgeWatch.Stop();CheckEdges(low);await Task.Delay(425);
        await WaitView(()=>filmJobs==0,"start");
        Expect(frames.Count==31 && frames.ContainsKey(30),"film start");
        CaptureView("start");
        var pressed=frames[1].tile;
        pressed.RaiseEvent(new MouseButtonEventArgs(Mouse.PrimaryDevice,Environment.TickCount,MouseButton.Left){RoutedEvent=Mouse.MouseDownEvent});
        film.RaiseEvent(new MouseButtonEventArgs(Mouse.PrimaryDevice,Environment.TickCount,MouseButton.Left){RoutedEvent=Mouse.MouseUpEvent});
        Expect(index==1,"click thumbnail");
        Load(ItemCount-1-index);await Settled(ItemCount-1);CheckEdges(low);await Task.Delay(250);
        Expect(frames.Count==31 && frames.ContainsKey(ItemCount-1),"film end");
        BackToHome();
        LogPref("viewer done");
    }
}
