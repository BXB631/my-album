using System;
using System.IO;
using System.Text;
using System.Net;
using System.Diagnostics;
using System.Collections.Generic;
using System.Threading.Tasks;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shell;
using System.Windows.Controls.Primitives;
using System.Windows.Interop;
using System.Windows.Automation;

partial class Viewer {
    static Brush Paint(byte r,byte g,byte b){
        return new SolidColorBrush(Color.FromRgb(r,g,b));
    }
    static readonly Brush ink=Paint(238,238,240),dim=Paint(162,162,166),gold=Paint(206,176,133),
        panel=Paint(27,27,28),baseColor=Paint(18,18,18),line=Paint(47,47,49),hover=Paint(48,48,50);
    readonly Button filmToggle=new Button(),fullToggle=new Button();
    readonly Button heart=new Button(),detailsButton=new Button();
    readonly StackPanel rows=new StackPanel();
    readonly Border side=new Border{Width=288,Background=panel,Visibility=Visibility.Collapsed};
    readonly Popup more=new Popup{StaysOpen=false,AllowsTransparency=true,Placement=PlacementMode.Bottom};
    readonly TextBlock detailsTitle=Text("照片信息",18,ink);
    readonly ScrollViewer scroller=new ScrollViewer{VerticalScrollBarVisibility=ScrollBarVisibility.Auto};
    readonly HashSet<string> saving=new HashSet<string>();
    HashSet<string> favorites=new HashSet<string>();
    bool inLibrary;
    int detailsToken;
    Grid top;
    bool DetailsOpen {get{return side.Visibility==Visibility.Visible;}}
    static TextBlock Text(string value,double size,Brush color){
        return new TextBlock{Text=value,FontSize=size,Foreground=color,VerticalAlignment=VerticalAlignment.Center};
    }
    static StackPanel Row(){
        return new StackPanel{Orientation=Orientation.Horizontal,VerticalAlignment=VerticalAlignment.Center};
    }
    static ControlTemplate Flat(string shortcut){
        var border=new FrameworkElementFactory(typeof(Border));
        border.SetValue(Border.CornerRadiusProperty,new CornerRadius(5));
        border.SetValue(Border.BackgroundProperty,new TemplateBindingExtension(Control.BackgroundProperty));
        border.SetValue(Border.PaddingProperty,new TemplateBindingExtension(Control.PaddingProperty));
        var content=new FrameworkElementFactory(typeof(ContentPresenter));
        content.SetValue(ContentPresenter.HorizontalAlignmentProperty,new TemplateBindingExtension(Control.HorizontalContentAlignmentProperty));
        content.SetValue(ContentPresenter.VerticalAlignmentProperty,VerticalAlignment.Center);
        if(shortcut==null)border.AppendChild(content);
        else{
            var row=new FrameworkElementFactory(typeof(DockPanel));
            var key=new FrameworkElementFactory(typeof(TextBlock));
            key.SetValue(DockPanel.DockProperty,Dock.Right);
            key.SetValue(TextBlock.TextProperty,shortcut);
            key.SetValue(TextBlock.FontSizeProperty,12.0);
            key.SetValue(UIElement.OpacityProperty,.65);
            key.SetValue(FrameworkElement.VerticalAlignmentProperty,VerticalAlignment.Center);
            row.AppendChild(key);
            row.AppendChild(content);
            border.AppendChild(row);
        }
        return new ControlTemplate(typeof(Button)){VisualTree=border};
    }
    Button Add(StackPanel bar,string label,Action action,Button button=null,string shortcut=null){
        var b=button??new Button();
        b.Template=Flat(shortcut);b.Content=label;b.FontSize=13;b.Padding=new Thickness(10,0,10,0);
        b.Margin=new Thickness(2,0,2,0);b.Height=32;b.Foreground=ink;b.Background=Brushes.Transparent;
        b.Cursor=Cursors.Hand;b.Focusable=false;b.HorizontalContentAlignment=HorizontalAlignment.Center;
        b.MouseEnter+=delegate{b.Background=hover;};
        b.MouseLeave+=delegate{b.Background=Brushes.Transparent;};
        b.IsEnabledChanged+=delegate{b.Opacity=b.IsEnabled?1:.35;};
        b.Click+=delegate{more.IsOpen=false;action();};
        WindowChrome.SetIsHitTestVisibleInChrome(b,true);
        bar.Children.Add(b);
        return b;
    }
    Button IconButton(StackPanel row,string name,string glyph,Action action,Button button=null){
        var b=Add(row,glyph,action,button);
        b.FontFamily=new FontFamily("Segoe MDL2 Assets");b.FontSize=17;b.Width=34;b.Padding=new Thickness(0);
        b.ToolTip=name;AutomationProperties.SetName(b,name);
        return b;
    }
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd,int attr,ref int value,int size);
    void Maximize(){
        if(fullscreen){FullScreen();return;}
        WindowState=WindowState==WindowState.Maximized?WindowState.Normal:WindowState.Maximized;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct ScreenBounds { public int left,top,right,bottom; }
    [StructLayout(LayoutKind.Sequential)]
    struct DisplayInfo { public int size;public ScreenBounds monitor,work;public uint flags; }
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr window,uint flags);
    [DllImport("user32.dll",EntryPoint="GetMonitorInfoW")]
    static extern bool MonitorInfo(IntPtr monitor,ref DisplayInfo info);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window,out ScreenBounds bounds);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr window,ref System.Drawing.Point origin);

    // WindowChrome includes the invisible resize frame in its maximized client area.
    void FitWorkArea(){
        if(WindowState==WindowState.Minimized)return;
        var shell=Content as Grid;
        if(shell==null)return;
        var margin=new Thickness(0);
        if(WindowState==WindowState.Maximized && !fullscreen){
            var source=PresentationSource.FromVisual(this) as HwndSource;
            if(source==null || source.CompositionTarget==null)return;
            var display=new DisplayInfo{size=Marshal.SizeOf(typeof(DisplayInfo))};
            var start=new System.Drawing.Point();
            ScreenBounds client;
            if(!MonitorInfo(MonitorFromWindow(source.Handle,2),ref display) ||
               !GetClientRect(source.Handle,out client) || !ClientToScreen(source.Handle,ref start))return;
            var area=display.work;
            var scale=source.CompositionTarget.TransformFromDevice;
            margin=new Thickness(Math.Max(0,area.left-start.X)*scale.M11,Math.Max(0,area.top-start.Y)*scale.M22,
                Math.Max(0,start.X+client.right-area.right)*scale.M11,Math.Max(0,start.Y+client.bottom-area.bottom)*scale.M22);
        }
        if(shell.Margin!=margin)shell.Margin=margin;
    }
    void ResizeFrame(){
        FitWorkArea();
        bool max=WindowState==WindowState.Maximized;
        if(home!=null){
            home.Margin=new Thickness(max?0:4);
            if(home.CoreWebView2!=null && !closed)home.CoreWebView2.PostWebMessageAsString(max?"maximized":"normal");
        }
    }
    StackPanel CaptionButtons(){
        var buttons=Row();buttons.HorizontalAlignment=HorizontalAlignment.Right;
        buttons.VerticalAlignment=VerticalAlignment.Top;buttons.Margin=new Thickness(4,0,9,0);
        var min=IconButton(buttons,"最小化","\uE921",()=>WindowState=WindowState.Minimized);
        var max=IconButton(buttons,"最大化","\uE922",Maximize);
        var close=IconButton(buttons,"关闭窗口","\uE8BB",Close);
        foreach(Button b in buttons.Children){
            b.Height=28;b.Width=32;b.FontSize=10;b.Margin=new Thickness(1,0,1,0);b.Cursor=Cursors.Arrow;
            b.Foreground=dim;b.Focusable=false;
        }
        close.MouseEnter+=delegate{close.Background=Paint(164,52,59);close.Foreground=Brushes.White;};
        close.MouseLeave+=delegate{close.Foreground=dim;};
        StateChanged+=delegate{
            max.Content=WindowState==WindowState.Maximized?"\uE923":"\uE922";
            max.ToolTip=WindowState==WindowState.Maximized?"还原":"最大化";
        };
        return buttons;
    }
    void BuildFrame(Grid shell){
        FontFamily=new FontFamily("Segoe UI, Microsoft YaHei UI");
        Background=shell.Background=baseColor;
        WindowChrome.SetWindowChrome(this,new WindowChrome{
            CaptionHeight=48,ResizeBorderThickness=new Thickness(5),GlassFrameThickness=new Thickness(1),
            CornerRadius=new CornerRadius(8),UseAeroCaptionButtons=false
        });
        SourceInitialized+=delegate{
            const int immersiveDarkMode=20,cornerPreference=33,borderColor=34;
            var hwnd=new WindowInteropHelper(this).Handle;
            int dark=1,round=2,border=0x383838;
            DwmSetWindowAttribute(hwnd,immersiveDarkMode,ref dark,4);
            DwmSetWindowAttribute(hwnd,cornerPreference,ref round,4);
            DwmSetWindowAttribute(hwnd,borderColor,ref border,4);
        };
        StateChanged+=delegate{ResizeFrame();};
        SizeChanged+=delegate{FitWorkArea();};
        LocationChanged+=delegate{FitWorkArea();};
    }
    void StyleTracks(){
        var scrollbar=(Style)System.Windows.Markup.XamlReader.Parse(@"
          <Style xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation'
                 xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml' TargetType='ScrollBar'>
            <Setter Property='Width' Value='7'/>
            <Setter Property='Template'><Setter.Value>
              <ControlTemplate TargetType='ScrollBar'>
                <Track x:Name='PART_Track' IsDirectionReversed='True' Orientation='Vertical'>
                  <Track.DecreaseRepeatButton><RepeatButton Command='ScrollBar.PageUpCommand' Opacity='0'/></Track.DecreaseRepeatButton>
                  <Track.Thumb><Thumb><Thumb.Template><ControlTemplate TargetType='Thumb'>
                    <Border Margin='1,0' Background='{DynamicResource ScrollThumb}' Opacity='0.55' CornerRadius='3'/>
                  </ControlTemplate></Thumb.Template></Thumb></Track.Thumb>
                  <Track.IncreaseRepeatButton><RepeatButton Command='ScrollBar.PageDownCommand' Opacity='0'/></Track.IncreaseRepeatButton>
                </Track>
              </ControlTemplate>
            </Setter.Value></Setter>
          </Style>");
        scroller.Resources["ScrollThumb"]=dim;
        scroller.Resources[typeof(ScrollBar)]=scrollbar;
        var template=(ControlTemplate)System.Windows.Markup.XamlReader.Parse(@"
          <ControlTemplate xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation'
                 xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml' TargetType='Slider'>
           <Grid Background='Transparent' Height='26'>
            <Border Height='3' Background='#4A4A4B' CornerRadius='2'/>
            <Track x:Name='PART_Track'>
             <Track.DecreaseRepeatButton><RepeatButton Command='Slider.DecreaseLarge'>
              <RepeatButton.Template><ControlTemplate TargetType='RepeatButton'><Border Background='{DynamicResource PlaybackAccent}' Height='3'/></ControlTemplate></RepeatButton.Template>
             </RepeatButton></Track.DecreaseRepeatButton>
             <Track.Thumb><Thumb Width='12'><Thumb.Template><ControlTemplate TargetType='Thumb'>
               <Ellipse Fill='{DynamicResource PlaybackAccent}' Height='12'/>
             </ControlTemplate></Thumb.Template></Thumb></Track.Thumb>
             <Track.IncreaseRepeatButton><RepeatButton Command='Slider.IncreaseLarge' Opacity='0'/></Track.IncreaseRepeatButton>
            </Track>
           </Grid>
          </ControlTemplate>");
        seek.Resources["PlaybackAccent"]=volume.Resources["PlaybackAccent"]=gold;
        seek.Template=volume.Template=template;
    }
    void BuildViewer(DockPanel root,bool fromGallery){
        root.Background=stage.Background=Paint(32,32,32);StyleTracks();
        WindowChrome.SetIsHitTestVisibleInChrome(root,true);
        var shade=new LinearGradientBrush(Color.FromArgb(180,12,12,13),Color.FromArgb(0,12,12,13),90);
        top=new Grid{Height=64,Background=shade};
        var left=Row();left.HorizontalAlignment=HorizontalAlignment.Left;left.Margin=new Thickness(13,0,0,10);
        var back=IconButton(left,fromGallery?"返回图库":"关闭","\uE76B",BackToHome);
        back.FontSize=15;
        Add(left,"实况",ToggleLive,live);live.Foreground=gold;live.ToolTip="实况照片 (L)";
        var right=Row();right.HorizontalAlignment=HorizontalAlignment.Right;
        right.Margin=new Thickness(0,0,0,10);
        IconButton(right,"收藏","\uEB51",SaveFavorite,heart);
        IconButton(right,"信息 (I)","\uE946",ToggleDetails,detailsButton);
        var menu=IconButton(right,"更多","\uE712",()=>more.IsOpen=true);
        right.Children.Add(new Border{Width=1,Height=14,Background=Tint(68),Margin=new Thickness(10,0,5,0)});
        var caption=CaptionButtons();caption.VerticalAlignment=VerticalAlignment.Center;
        right.Children.Add(caption);
        top.Children.Add(left);top.Children.Add(right);
        top.MouseLeftButtonDown+=(s,e)=>{
            if(fullscreen || e.Handled)return;
            if(e.ClickCount==2)Maximize();else DragHome();
        };
        var options=new StackPanel{Width=202};
        // The placement target uses the MDL2 symbol font. Keep popup text independent.
        System.Windows.Documents.TextElement.SetFontFamily(options,FontFamily);
        Add(options,"底部胶片栏 · 开",ToggleFilm,filmToggle,"B");
        Add(options,"全屏",FullScreen,fullToggle,"F11");
        Add(options,"实际大小 (100%)",Zoom,zoomButton,"空格");
        Add(options,"色彩管理 · 开",Toggle,mode,"C");
        options.Children.Add(new Border{Height=1,Margin=new Thickness(9,5,9,5),Background=line});
        Add(options,"用系统默认应用打开",()=>OpenSource("system"));
        Add(options,"用 Windows 照片打开",Compare,systemButton,"P");
        Add(options,"打开文件所在位置",()=>OpenSource("reveal"));
        foreach(var child in options.Children){
            var b=child as Button;if(b!=null)b.HorizontalContentAlignment=HorizontalAlignment.Left;
        }
        more.PlacementTarget=menu;more.HorizontalOffset=-171;more.VerticalOffset=5;
        more.Child=new Border{Background=panel,BorderBrush=line,BorderThickness=new Thickness(1),CornerRadius=new CornerRadius(9),Padding=new Thickness(6),Child=options};
        var details=new DockPanel{Margin=new Thickness(20,54,14,16)};
        var heading=Row();heading.Margin=new Thickness(0,0,0,8);
        detailsTitle.Width=211;detailsTitle.FontWeight=FontWeights.SemiBold;
        heading.Children.Add(detailsTitle);IconButton(heading,"关闭信息","\uE711",HideDetails).FontSize=13;
        DockPanel.SetDock(heading,Dock.Top);details.Children.Add(heading);
        scroller.Content=rows;details.Children.Add(scroller);side.Child=details;
        DockPanel.SetDock(side,Dock.Right);root.Children.Add(side);
        root.Children.Add(stage);
        BuildEdges();
        root.SizeChanged+=delegate{
            side.Width=root.ActualWidth<830?252:288;detailsTitle.Width=side.Width-77;
        };
    }
    void SyncHeader(){
        if(displayed==null)return;
        heart.Visibility=inLibrary?Visibility.Visible:Visibility.Collapsed;
        bool saved=favorites.Contains(displayed);
        heart.Content=saved?"\uEB52":"\uEB51";heart.Foreground=saved?gold:Brushes.White;
        heart.ToolTip=saved?"取消收藏":"收藏";
        heart.IsEnabled=!saving.Contains(displayed);
        if(DetailsOpen)ShowDetails();
    }
    static string MediaId(string path){
        return Convert.ToBase64String(Encoding.UTF8.GetBytes(path)).TrimEnd('=').Replace('+','-').Replace('/','_');
    }
    WebClient Client(){
        var client=new WebClient{Proxy=null,Encoding=Encoding.UTF8};
        client.Headers["X-Album-Session"]=sessionToken;
        return client;
    }
    async void SaveFavorite(){
        string path=displayed;
        if(path==null || !inLibrary || !saving.Add(path))return;
        string id=MediaId(path);
        bool enabled=!favorites.Contains(path);
        heart.IsEnabled=false;
        try{
            using(var client=Client()){
                client.Headers["Content-Type"]="application/json";
                await client.UploadStringTaskAsync(origin+"/api/library/favorite","POST",
                    "{\"id\":\""+id+"\",\"enabled\":"+(enabled?"true":"false")+"}");
            }
            if(enabled)favorites.Add(path);else favorites.Remove(path);
            if(!closed)home.CoreWebView2.PostWebMessageAsString("favorite:"+id+":"+(enabled?"1":"0"));
        }catch(Exception){if(!closed)Notice("收藏保存失败");}
        finally{saving.Remove(path);if(!closed && path==displayed)SyncHeader();}
    }
    void ToggleDetails(){if(DetailsOpen)HideDetails();else ShowDetails();}
    void HideDetails(){
        if(!DetailsOpen)return;
        RestoreView();
        detailsToken++;side.Visibility=Visibility.Collapsed;detailsButton.Foreground=Brushes.White;
        rows.Children.Clear();
    }
    void Detail(string key,string value){
        var pair=new StackPanel{Margin=new Thickness(0,11,9,0)};
        pair.Children.Add(Text(key,12,dim));
        var item=Text(value,value.Length>=28?12:14,ink);item.TextWrapping=TextWrapping.Wrap;item.Margin=new Thickness(0,4,0,12);
        pair.Children.Add(item);pair.Children.Add(new Border{Height=1,Background=line});
        rows.Children.Add(pair);
    }
    static string ReadStandalone(string path,string clip){
        var dir=AppDomain.CurrentDomain.BaseDirectory;
        var args="\""+Path.Combine(dir,@"gallery\lib\viewer-details.js")+"\" \""+path+"\" "+(IsVideo(path)?"video":"image")+" \""+clip+"\"";
        using(var p=Process.Start(new ProcessStartInfo(Path.Combine(dir,@"runtime\node.exe"),args){
            CreateNoWindow=true,UseShellExecute=false,RedirectStandardOutput=true,StandardOutputEncoding=Encoding.UTF8
        })){
            string output=p.StandardOutput.ReadToEnd();
            p.WaitForExit();if(p.ExitCode!=0)throw new IOException();return output;
        }
    }
    async void ShowDetails(){
        var path=displayed;
        if(path==null)return;
        int token=++detailsToken;
        if(!DetailsOpen)RememberView();
        side.Visibility=Visibility.Visible;detailsButton.Foreground=gold;
        detailsTitle.Text=IsVideo(path)?"视频信息":"照片信息";
        rows.Children.Clear();scroller.ScrollToTop();
        var src=photo.Source as BitmapSource;
        Detail("位置",(index+1)+" / "+ItemCount);
        if(!IsVideo(path) && src!=null && !showingSmall){
            Detail("分辨率",src.PixelWidth+" × "+src.PixelHeight);
        }else if(IsVideo(path) && opened && surface!=null){
            var w=surface.Get("dwidth");var h=surface.Get("dheight");
            Detail("分辨率",surface.Number("video-params/rotate")%180==0?w+" × "+h:h+" × "+w);
            Detail("显示方式",info.Text.Split('·')[0].Trim());
        }
        try{
            await Task.Delay(130);
            if(token!=detailsToken || closed)return;
            string data;
            if(inLibrary){
                using(var client=Client())data=await client.DownloadStringTaskAsync(origin+"/api/desktop/info?id="+MediaId(path));
            }else{
                string clip;pairs.TryGetValue(path,out clip);
                data=await Task.Run(()=>ReadStandalone(path,clip));
            }
            if(token!=detailsToken || closed || displayed!=path)return;
            foreach(string row in data.Split('\n')){
                var parts=row.Split('\t');if(parts.Length==2)Detail(parts[0],parts[1]);
            }
            if(!IsVideo(path))Detail("显示来源",showingSmall?"快速预览":shownManaged?"原图 · 色彩管理已开启":"原图 · 未转换");
        }catch(Exception){if(token==detailsToken && !closed)Detail("文件信息","读取失败");}
    }

    double zoom=1;
    bool CanPan {get{return photo.Source!=null && videoPath==null &&
        (photo.Width>stage.ActualWidth+.5 || photo.Height>stage.ActualHeight+.5);}}
    Point? pendingPixels;
    Action stopZoom;
    void EndZoom(){
        if(stopZoom!=null){stopZoom();stopZoom=null;}
    }
    void ResetScale(){pendingPixels=null;EndZoom();zoom=1;actual=false;dx=dy=0;}
    void Fit(){ResetScale();LayoutPhoto();}
    void Zoom(){
        if(!PrepareZoom())return;
        if(actual || pendingPixels.HasValue){Fit();return;}
        var center=new Point(stage.ActualWidth/2,stage.ActualHeight/2);
        if(showingSmall){pendingPixels=center;return;}
        var fit=PixelFit((BitmapSource)photo.Source);
        if(fit<=0)return;
        SetZoom(1/fit,center);
        actual=true;LayoutPhoto();
    }
    double PixelFit(BitmapSource b){
        var host=PresentationSource.FromVisual(this);
        if(host==null)return 0;
        var dpi=host.CompositionTarget.TransformToDevice;
        return Math.Min(stage.ActualWidth*dpi.M11/b.PixelWidth,stage.ActualHeight*dpi.M22/b.PixelHeight);
    }
    void SetZoom(double scale,Point point){
        var ratio=scale/zoom;
        actual=false;
        dx=point.X-stage.ActualWidth/2-(point.X-stage.ActualWidth/2-dx)*ratio;
        dy=point.Y-stage.ActualHeight/2-(point.Y-stage.ActualHeight/2-dy)*ratio;
        zoom=scale;LayoutPhoto();
    }
    bool PrepareZoom(){
        if(videoPath!=null || photo.Source==null || displayed!=FileAt(index) || IsVideo(displayed))return false;
        EndZoom();
        if(surface!=null || player!=null || livePreparing)StopLive();
        savedView=null;
        return true;
    }
    void ZoomAt(double factor,Point point){
        if(!PrepareZoom())return;
        pendingPixels=null;
        var fit=PixelFit((BitmapSource)photo.Source);
        if(fit<=0)return;
        SetZoom(Math.Max(Math.Min(1,1/fit),Math.Min(Math.Max(5,1/fit),factor)),point);
    }
    void DoubleTap(Point point){
        if(!PrepareZoom())return;
        if(showingSmall){
            if(pendingPixels.HasValue || zoom!=1)Fit();
            else pendingPixels=point;
            return;
        }
        double fit=PixelFit((BitmapSource)photo.Source);
        if(fit<=0)return;
        bool toPixels=!actual && Math.Abs(zoom-1)<.001;
        double from=zoom,to=toPixels?1/fit:1;
        var timer=Stopwatch.StartNew();
        EventHandler tick=null;
        tick=delegate{
            double t=Math.Min(1,timer.Elapsed.TotalMilliseconds/190);
            SetZoom(from+(to-from)*(1-Math.Pow(1-t,3)),point);
            if(t>=1){
                EndZoom();
                actual=toPixels;zoom=to;
                if(!actual)dx=dy=0;
                LayoutPhoto();
            }
        };
        stopZoom=()=>CompositionTarget.Rendering-=tick;
        CompositionTarget.Rendering+=tick;
    }
    Action savedView;
    void RememberView(){
        EndZoom();
        var source=displayed;double z=zoom,x=dx,y=dy;bool pixels=actual;
        savedView=delegate{
            if(source!=displayed)return;
            EndZoom();zoom=z;dx=x;dy=y;actual=pixels;
        };
    }
    void RestoreView(){
        if(savedView!=null)savedView();
        savedView=null;
    }
    void Pan(Point p){
        savedView=null;
        dx+=p.X-anchor.X;dy+=p.Y-anchor.Y;anchor=p;LayoutPhoto();
    }
    void BindInput(){
        stage.MouseWheel+=(s,e)=>{
            if(videoPath==null && !stage.IsMouseCaptured)ZoomAt(zoom*Math.Exp(e.Delta*.0015),e.GetPosition(stage));
            e.Handled=true;
        };
        stage.MouseLeftButtonDown+=(s,e)=>{
            if(videoPath!=null){
                ToggleVideo();if(e.ClickCount==2)FullScreen();return;
            }
            if(e.ClickCount==2)DoubleTap(e.GetPosition(stage));
            else if(CanPan){EndZoom();anchor=e.GetPosition(stage);stage.CaptureMouse();}
        };
        stage.MouseMove+=(s,e)=>{if(stage.IsMouseCaptured && e.LeftButton==MouseButtonState.Pressed)Pan(e.GetPosition(stage));};
        stage.MouseLeftButtonUp+=delegate{stage.ReleaseMouseCapture();};
        stage.LostMouseCapture+=delegate{CheckPointer();};
        Point start=new Point(),lastTap=new Point();int tapped=0;
        TouchDevice touch=null;
        stage.TouchDown+=(s,e)=>{
            if(videoPath!=null)return;
            e.Handled=true;
            if(touch!=null)return;
            touch=e.TouchDevice;start=anchor=e.GetTouchPoint(stage).Position;touch.Capture(stage);
        };
        stage.TouchMove+=(s,e)=>{
            if(touch!=e.TouchDevice)return;
            e.Handled=true;if(CanPan)Pan(e.GetTouchPoint(stage).Position);
        };
        stage.TouchUp+=(s,e)=>{
            if(touch!=e.TouchDevice)return;
            e.Handled=true;touch=null;e.TouchDevice.Capture(null);
            var p=e.GetTouchPoint(stage).Position;var delta=p-start;
            if(!CanPan && Math.Abs(delta.X)>55 && Math.Abs(delta.X)>1.2*Math.Abs(delta.Y))Load(delta.X>0?-1:1);
            else if(delta.Length<5){
                if(tapped!=0 && (uint)(e.Timestamp-tapped)<400 && (p-lastTap).Length<28){DoubleTap(p);tapped=0;}
                else{tapped=e.Timestamp;lastTap=p;}
            }
        };
        stage.LostTouchCapture+=(s,e)=>{if(e.TouchDevice==touch)touch=null;};
        PreviewKeyDown+=(s,e)=>{
            if(e.Key==Key.F11 && Keyboard.Modifiers==ModifierKeys.None){
                e.Handled=true;
                if(!e.IsRepeat){more.IsOpen=false;FullScreen();}
                return;
            }
            if(OnHome || (e.IsRepeat && e.Key!=Key.Left && e.Key!=Key.Right))return;
            if(more.IsOpen && e.Key==Key.Escape){more.IsOpen=false;e.Handled=true;return;}
            if(DetailsOpen && e.Key==Key.Escape){HideDetails();e.Handled=true;return;}
            switch(e.Key){
                case Key.O:Choose((Keyboard.Modifiers&ModifierKeys.Shift)!=0);break;
                case Key.Left:Load(-1);break;
                case Key.Right:Load(1);break;
                case Key.C:Toggle();break;
                case Key.L:ToggleLive();break;
                case Key.P:Compare();break;
                case Key.I:ToggleDetails();break;
                case Key.D0:case Key.NumPad0:Fit();break;
                case Key.Space:if(videoPath!=null)ToggleVideo();else Zoom();break;
                case Key.M:if(videoPath!=null)Mute();break;
                case Key.F:FullScreen();break;
                case Key.B:ToggleFilm();break;
                case Key.Escape:
                    if(fullscreen)FullScreen();
                    else if(home!=null)BackToHome();
                    else {Fit();upper.Hide(true);lower.Hide(true);}
                    break;
                default:return;
            }
            e.Handled=true;
        };
    }
}
