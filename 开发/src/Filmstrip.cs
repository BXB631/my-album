using System;
using System.IO;
using System.Linq;
using System.Net;
using System.Collections.Generic;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;

partial class Viewer {
    const double Pitch=25;
    sealed class Frame {
        public int position;
        public string path,name;
        public WebClient pending;
        public readonly Border tile=new Border{Background=Tint(25),CornerRadius=new CornerRadius(3)};
        public bool started;
        public BitmapSource pixels;
    }
    readonly Dictionary<int,Frame> frames=new Dictionary<int,Frame>();
    readonly Canvas track=new Canvas{Background=Brushes.Transparent,ClipToBounds=true};
    readonly Border film=new Border{Height=64,Background=Glass(220),CornerRadius=new CornerRadius(15),
        BorderBrush=Tint(32),BorderThickness=new Thickness(1),Padding=new Thickness(9,0,9,0),Cursor=Cursors.Hand};
    int filmJobs,filmIndex=-1,filmStart,filmCount,downIndex,downTile,wheelDelta;
    readonly TranslateTransform drift=new TranslateTransform();
    double downX;
    bool scrubbing;
    void BindFilm(){
        film.Child=track;track.RenderTransform=drift;
        track.SizeChanged+=delegate{UpdateFilm();};
        film.MouseWheel+=(s,e)=>{
            e.Handled=true;if(film.IsMouseCaptured)return;
            if(Math.Sign(wheelDelta)!=Math.Sign(e.Delta))wheelDelta=0;
            wheelDelta+=e.Delta;
            if(Math.Abs(wheelDelta)>=120){Load(-Math.Sign(wheelDelta));wheelDelta%=120;}
        };
        film.MouseLeftButtonDown+=(s,e)=>{
            e.Handled=true;
            downX=e.GetPosition(film).X;downIndex=index;downTile=-1;scrubbing=false;
            var tile=e.OriginalSource as Border;
            if(tile!=null && tile.Tag is int)downTile=(int)tile.Tag;
            film.CaptureMouse();
        };
        film.MouseMove+=(s,e)=>{
            if(film.IsMouseCaptured && e.LeftButton==MouseButtonState.Pressed)Scrub(e.GetPosition(film).X);
        };
        film.MouseLeftButtonUp+=(s,e)=>{
            if(!film.IsMouseCaptured)return;
            e.Handled=true;
            int hit=scrubbing?-1:downTile;
            film.ReleaseMouseCapture();
            if(hit>=0 && hit!=index)Load(hit-index);
        };
        film.LostMouseCapture+=delegate{
            scrubbing=false;
            double offset=drift.X;
            drift.X=0;
            drift.BeginAnimation(TranslateTransform.XProperty,new DoubleAnimation(offset,0,TimeSpan.FromMilliseconds(110)){FillBehavior=FillBehavior.Stop});
            CheckPointer();
        };
    }
    void Scrub(double x){
        if(Math.Abs(x-downX)>4)scrubbing=true;
        if(!scrubbing)return;
        int target=Math.Max(0,Math.Min(ItemCount-1,downIndex+(int)Math.Round((downX-x)/Pitch)));
        if(target!=index)Load(target-index);
        drift.BeginAnimation(TranslateTransform.XProperty,null);
        double offset=x-downX+(target-downIndex)*Pitch;
        drift.X=target>filmCount/2 && target<ItemCount-1-filmCount/2 && Math.Abs(offset)<=Pitch/2?offset:0;
    }
    void RemoveFrame(Frame f){
        frames.Remove(f.position);track.Children.Remove(f.tile);
        if(f.pending!=null)f.pending.CancelAsync();
    }
    void ClearFilm(){
        if(film.IsMouseCaptured)film.ReleaseMouseCapture();
        foreach(var f in frames.Values.ToArray())RemoveFrame(f);
        filmIndex=-1;wheelDelta=0;
    }
    void ArrangeFrame(Frame f,bool animate){
        int distance=f.position-index;
        bool selected=distance==0;
        Frame center;
        frames.TryGetValue(index,out center);
        var src=center==null?null:center.pixels;
        double width=src==null?48:Math.Min(76,Math.Max(40,48.0*src.PixelWidth/src.PixelHeight+6));
        var tile=f.tile;
        double x=track.ActualWidth/2+(index-filmStart-(filmCount-1)/2.0)*Pitch;
        if(selected)x-=width/2;
        else x+=Math.Sign(distance)*(width/2+5+(Math.Abs(distance)-1)*Pitch)+(distance<0?-23:0);
        double old=Canvas.GetLeft(tile);
        tile.Width=selected?width:23;tile.Height=selected?54:42;
        tile.BorderThickness=new Thickness(selected?1.5:0);
        tile.BorderBrush=selected?gold:null;
        tile.CornerRadius=new CornerRadius(selected?6:3);
        tile.Opacity=selected?1:.91;
        Canvas.SetTop(tile,selected?4:10);
        Canvas.SetLeft(tile,x);
        if(animate && !double.IsNaN(old) && Math.Abs(old-x)>1){
            tile.BeginAnimation(Canvas.LeftProperty,new DoubleAnimation(old,x,TimeSpan.FromMilliseconds(125)){
                FillBehavior=FillBehavior.Stop,EasingFunction=new QuadraticEase{EasingMode=EasingMode.EaseOut}});
        }else if(tile.HasAnimatedProperties && scrubbing)tile.BeginAnimation(Canvas.LeftProperty,null);
    }
    void UpdateFilm(){
        if(lower==null || !lower.visible || !HasFilm || closed)return;
        int radius=Math.Min(15,Math.Max(1,(int)((track.ActualWidth-83)/(2*Pitch))));
        filmCount=Math.Min(ItemCount,2*radius+1);
        filmStart=Math.Max(0,Math.Min(index-radius,ItemCount-filmCount));
        foreach(var f in frames.Values.ToArray()){
            if(f.position<filmStart || f.position>=filmStart+filmCount || FileAt(f.position)!=f.path)RemoveFrame(f);
        }
        for(int i=filmStart;i<filmStart+filmCount;i++){
            var path=FileAt(i);
            if(path==null || frames.ContainsKey(i))continue;
            var f=new Frame{position=i,path=path,name=ThumbAt(i)};
            f.tile.Tag=i;
            RenderOptions.SetBitmapScalingMode(f.tile,BitmapScalingMode.HighQuality);
            frames.Add(i,f);track.Children.Add(f.tile);
        }
        bool slide=!scrubbing && filmIndex>=0 && Math.Abs(filmIndex-index)==1;
        foreach(var f in frames.Values)ArrangeFrame(f,slide);
        filmIndex=index;
        PumpFilm();
    }
    bool StillNeeded(Frame f){
        Frame current;
        return !closed && frames.TryGetValue(f.position,out current) && current==f;
    }
    void PumpFilm(){
        while(filmJobs<3 && lower.visible && !closed){
            var next=frames.Values.Where(f=>!f.started).OrderBy(f=>Math.Abs(f.position-index)).FirstOrDefault();
            if(next==null)return;
            ReadFilm(next);
        }
    }
    static BitmapSource Tiny(Stream stream){
        var b=new BitmapImage();b.BeginInit();b.StreamSource=stream;
        b.CacheOption=BitmapCacheOption.OnLoad;b.DecodePixelWidth=128;
        b.EndInit();b.Freeze();return b;
    }
    static BitmapSource LocalFrame(string path,string name){
        if(name!=null)return ReadCachedThumb(name,128);
        var thumb=WindowsPreview(path,false);
        if(thumb!=null || IsVideo(path))return thumb;
        using(var file=File.OpenRead(path)){
            var small=new WriteableBitmap(SmallFrame(file,true));
            small.Freeze();return small;
        }
    }
    async void ReadFilm(Frame f){
        f.started=true;filmJobs++;
        try{
            if(f.name==null)await Task.Delay(90);
            if(!StillNeeded(f))return;
            var src=await Task.Run(()=>LocalFrame(f.path,f.name));
            if(src==null && f.name!=null){
                await Task.Delay(110);
                if(!StillNeeded(f))return;
                using(var client=Client()){
                    f.pending=client;
                    var data=await client.DownloadDataTaskAsync(origin+"/api/thumb/"+MediaId(f.path));
                    f.pending=null;
                    if(!StillNeeded(f))return;
                    src=await Task.Run(()=>{using(var input=new MemoryStream(data))return Tiny(input);});
                }
            }
            if(!StillNeeded(f))return;
            if(src==null)throw new IOException();
            f.pixels=src;
            f.tile.Background=new ImageBrush(src){Stretch=Stretch.UniformToFill};
            if(f.position==index)foreach(var tile in frames.Values)ArrangeFrame(tile,false);
        }catch(Exception){
            if(StillNeeded(f)){
                var mark=Text(IsVideo(f.path)?"▷":"·",12,Brushes.Silver);
                mark.HorizontalAlignment=HorizontalAlignment.Center;mark.IsHitTestVisible=false;
                f.tile.Child=mark;
            }
        }finally{f.pending=null;filmJobs--;PumpFilm();}
    }
}
