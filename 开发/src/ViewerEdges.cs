using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Threading;

partial class Viewer {
    static Brush Tint(byte alpha){return new SolidColorBrush(Color.FromArgb(alpha,255,255,255));}
    static Brush Glass(byte alpha){return new SolidColorBrush(Color.FromArgb(alpha,26,26,28));}

    // Photos share the main HWND. Only mpv's native video surface needs popups.
    readonly Canvas edgeLayer=new Canvas{ClipToBounds=true};
    bool NeedsOverlay {get{return surface!=null || heldSurface!=null;}}
    sealed class Edge {
        readonly Popup host;
        readonly Viewer owner;
        public bool IsOpen {get{return host.IsOpen || bar.Parent==owner.edgeLayer;}}
        public readonly FrameworkElement bar;
        public bool visible;
        readonly DispatcherTimer delay=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(1500)};
        readonly Action dismissed;
        public Edge(Viewer viewer,FrameworkElement content,Action onHide=null){
            owner=viewer;bar=content;bar.Opacity=0;dismissed=onHide;
            host=new Popup{AllowsTransparency=true,PlacementTarget=owner.viewerPanel,
                Placement=PlacementMode.RelativePoint,StaysOpen=true,Focusable=false};
            bar.LostMouseCapture+=delegate{
                if(host.IsOpen!=owner.NeedsOverlay)owner.Dispatcher.BeginInvoke(new Action(owner.SyncEdgeHosts));
            };
            delay.Tick+=delegate{
                if(bar.IsMouseOver || bar.IsMouseCaptureWithin)delay.Stop();
                else Hide(false);
            };
        }
        public void SyncHost(){
            if(!IsOpen || bar.IsMouseCaptureWithin || owner.more.IsOpen || host.IsOpen==owner.NeedsOverlay)return;
            if(owner.NeedsOverlay){
                owner.edgeLayer.Children.Remove(bar);
                host.Child=bar;host.IsOpen=true;
            }else{
                host.IsOpen=false;host.Child=null;
                owner.edgeLayer.Children.Add(bar);
            }
        }
        public void Update(bool inside,bool engaged){
            if(inside || engaged){
                delay.Stop();
                if(!visible && inside){
                    visible=true;
                    if(!IsOpen){
                        if(owner.NeedsOverlay){host.Child=bar;host.IsOpen=true;}
                        else owner.edgeLayer.Children.Add(bar);
                    }
                    Fade(1);
                }
            }else if(visible && !delay.IsEnabled)delay.Start();
        }
        void Fade(double value){
            var f=new DoubleAnimation(bar.Opacity,value,TimeSpan.FromMilliseconds(180)){
                EasingFunction=new QuadraticEase{EasingMode=EasingMode.EaseOut}};
            if(value==0)f.Completed+=delegate{if(!visible)Hide(true);};
            bar.BeginAnimation(UIElement.OpacityProperty,f);
        }
        public void Hide(bool now){
            delay.Stop();visible=false;
            if(!IsOpen)return;
            if(!now){Fade(0);return;}
            if(host.IsOpen){host.IsOpen=false;host.Child=null;}
            else owner.edgeLayer.Children.Remove(bar);
            bar.BeginAnimation(UIElement.OpacityProperty,null);
            if(dismissed!=null)dismissed();
        }
        public void Place(double x,double y,double w){
            bar.Width=w;
            Canvas.SetLeft(bar,x);Canvas.SetTop(bar,y);
            if(host.IsOpen && host.HorizontalOffset==x)host.HorizontalOffset=x+.01;
            host.HorizontalOffset=x;host.VerticalOffset=y;
        }
    }
    Edge upper,lower;
    readonly DispatcherTimer edgeWatch=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(65)};
    readonly DispatcherTimer noticeTime=new DispatcherTimer{Interval=TimeSpan.FromSeconds(5)};
    Border notice;
    bool filmEnabled=true,dismissing;
    bool HasFilm {get{return filmEnabled && ItemCount>0;}}
    bool HasTransport {get{return controls.Visibility==Visibility.Visible;}}
    void Notice(string message,double seconds=5){
        noticeTime.Stop();noticeTime.Interval=TimeSpan.FromSeconds(seconds);info.Text=message;
        notice.Visibility=Visibility.Visible;noticeTime.Start();
    }
    void ClearNotice(){noticeTime.Stop();notice.Visibility=Visibility.Collapsed;}
    void BuildEdges(){
        notice=new Border{Child=info,Background=Glass(225),HorizontalAlignment=HorizontalAlignment.Center,
            VerticalAlignment=VerticalAlignment.Center,CornerRadius=new CornerRadius(9),IsHitTestVisible=false,
            Visibility=Visibility.Collapsed,MaxWidth=510,Padding=new Thickness(15,9,15,9)};
        info.Margin=new Thickness(0);info.Foreground=Brushes.White;info.TextWrapping=TextWrapping.Wrap;
        stage.Children.Add(notice);Panel.SetZIndex(notice,10);
        noticeTime.Tick+=delegate{ClearNotice();};
        var bottom=new DockPanel{LastChildFill=false,Background=Brushes.Transparent};
        var transportBar=new DockPanel{Height=42};
        BuildControls(transportBar);
        var capsule=new Border{Child=transportBar,CornerRadius=new CornerRadius(12),ClipToBounds=true,
            Background=Glass(235),Margin=new Thickness(0,0,0,5)};
        capsule.SetBinding(VisibilityProperty,new System.Windows.Data.Binding("Visibility"){Source=controls});
        DockPanel.SetDock(capsule,Dock.Top);bottom.Children.Add(capsule);
        DockPanel.SetDock(film,Dock.Top);bottom.Children.Add(film);
        BindFilm();
        System.Windows.Shell.WindowChrome.SetIsHitTestVisibleInChrome(edgeLayer,true);
        ((Grid)Content).Children.Add(edgeLayer);
        upper=new Edge(this,top);
        lower=new Edge(this,bottom,ClearFilm);
        EdgeColors(top);EdgeColors(controls);
        bottom.MouseWheel+=(s,e)=>e.Handled=true;
        top.MouseWheel+=(s,e)=>e.Handled=true;
        LocationChanged+=delegate{PlaceEdges();};
        stage.SizeChanged+=delegate{PlaceEdges();};
        viewerPanel.SizeChanged+=delegate{PlaceEdges();};
        viewerPanel.IsVisibleChanged+=delegate{
            if(viewerPanel.IsVisible){PlaceEdges();edgeWatch.Start();}
            else DismissEdges();
        };
        edgeWatch.Tick+=delegate{CheckPointer();};
        Activated+=delegate{if(viewerPanel.IsVisible)edgeWatch.Start();};
        Deactivated+=delegate{DismissEdges();};
        more.Opened+=delegate{upper.Update(false,true);};
        more.Closed+=delegate{CheckPointer();SyncEdgeHosts();};
        viewerPanel.PreviewMouseMove+=(s,e)=>{
            if(!stage.IsMouseCaptured && !stage.AreAnyTouchesCaptured)CheckEdges(e.GetPosition(viewerPanel));
        };
    }
    void SyncEdgeHosts(){
        if(closed || dismissing)return;
        upper.SyncHost();lower.SyncHost();
    }
    void EdgeColors(Panel area){
        foreach(UIElement element in area.Children){
            var child=element as Panel;
            if(child!=null)EdgeColors(child);
            var b=element as Button;
            if(b==null)continue;
            if(b!=live)b.Foreground=Brushes.White;
            b.MouseEnter+=delegate{if((string)b.ToolTip!="关闭窗口")b.Background=Tint(42);};
            b.MouseLeave+=delegate{
                if(b!=live && b!=heart && b!=detailsButton)b.Foreground=Brushes.White;
            };
        }
    }
    void DismissEdges(){
        dismissing=true;more.IsOpen=false;edgeWatch.Stop();
        upper.Hide(true);lower.Hide(true);
        ClearNotice();dismissing=false;
    }
    void ToggleFilm(){
        filmEnabled=!filmEnabled;
        filmToggle.Content=filmEnabled?"底部胶片栏 · 开":"底部胶片栏 · 关";
        PlaceEdges();
        if(filmEnabled && HasFilm){lower.Update(true,false);UpdateFilm();CheckPointer();}
        else ClearFilm();
        Notice(filmEnabled?"胶片栏已开启，移到窗口底部可查看":"底部胶片栏已隐藏",1.5);
    }
    void PlaceEdges(){
        if(upper==null || !viewerPanel.IsVisible)return;
        double w=viewerPanel.ActualWidth,h=viewerPanel.ActualHeight;
        if(w<=0 || h<=0)return;
        upper.Place(0,0,w);
        film.Visibility=HasFilm?Visibility.Visible:Visibility.Collapsed;
        if(!HasFilm && !HasTransport){lower.Hide(true);return;}
        var width=Math.Min(856,Math.Max(1,stage.ActualWidth-42));
        if(!HasTransport)width=Math.Min(width,ItemCount*Pitch+80);
        else width=Math.Min(w-28,Math.Max(width,600));
        var x=Math.Max(0,(stage.ActualWidth-width)/2);
        lower.Place(x,h-12-(HasTransport?47:0)-(HasFilm?64:0),width);
        if(lower.visible)UpdateFilm();
    }
    void CheckPointer(){
        System.Drawing.Point screen;
        if(closed || !viewerPanel.IsVisible || WindowState==WindowState.Minimized || !IsActive ||
            !GetCursorPos(out screen) || PresentationSource.FromVisual(this)==null)return;
        CheckEdges(viewerPanel.PointFromScreen(new Point(screen.X,screen.Y)));
    }
    void CheckEdges(Point p){
        if(dismissing || stage.IsMouseCaptured || stage.AreAnyTouchesCaptured || closed || !viewerPanel.IsVisible)return;
        double h=viewerPanel.ActualHeight;
        bool inside=p.X>=0 && p.X<viewerPanel.ActualWidth && p.Y>=0 && p.Y<h;
        bool atTop=inside && (p.Y<60 || upper.bar.IsMouseOver);
        bool atBottom=inside && (p.X<stage.ActualWidth && p.Y>=h-90 || lower.bar.IsMouseOver) && (HasFilm || HasTransport);
        upper.Update(atTop && !lower.bar.IsMouseCaptureWithin,
            more.IsOpen || upper.bar.IsMouseCaptureWithin || upper.bar.IsMouseOver);
        bool before=lower.visible;
        lower.Update(atBottom && !upper.bar.IsMouseCaptureWithin && !more.IsOpen,
            seeking || lower.bar.IsMouseCaptureWithin || lower.bar.IsMouseOver);
        if(!before && lower.visible)PlaceEdges();
    }
}
