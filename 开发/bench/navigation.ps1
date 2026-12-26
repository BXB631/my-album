$s=Get-Content bench\fast.cs -Raw
$s=$s.Substring(0,$s.IndexOf('    // Entries'))+(Get-Content bench\navigation.txt -Raw)+$s.Substring($s.IndexOf('    void LayoutPhoto'))
$s=$s.Replace('readonly string[] files;','string[] files=new string[0];').Replace('    // A single STA worker keeps the codec warm. Closing stdin ends it with the viewer.','    sealed class Decoder {')
$a=$s.IndexOf('    static Process worker;');$b=$s.IndexOf('    static int Serve()')
$s=$s.Substring(0,$a)+$s.Substring($a,$b-$a).Replace('static ','').Replace('void StopWorker','public void StopWorker').Replace('BitmapSource ReadPhoto','public BitmapSource ReadPhoto')+"    }`n"+$s.Substring($b)
$s=$s.Replace('else if(icc) throw new Exception("未读到 ICC，按 C 查看未转换版本");','').Replace('            return result;','            var input=file as FileStream;
            if(input!=null && (input.Name.EndsWith(".jpg",StringComparison.OrdinalIgnoreCase)||input.Name.EndsWith(".jpeg",StringComparison.OrdinalIgnoreCase))){
                var metadata=b.Metadata as BitmapMetadata;
                int orientation=1;
                try{if(metadata!=null)orientation=Convert.ToInt32(metadata.GetQuery("/app1/ifd/{ushort=274}"));}catch(NotSupportedException){}
                if(orientation>=2 && orientation<=8){
                    var transform=new TransformGroup();
                    if(orientation==2 || orientation==4 || orientation==5 || orientation==7)transform.Children.Add(new ScaleTransform(-1,1));
                    int angle=orientation==3 || orientation==4?180:orientation==6 || orientation==7?90:orientation==5 || orientation==8?270:0;
                    if(angle!=0)transform.Children.Add(new RotateTransform(angle));
                    result=new TransformedBitmap(result,transform);
                }
            }
            return result;')
$s=$s.Replace('Viewer(string[] paths,int start) {
        files=paths; index=start;','Viewer(string initial) {
        Title="相片浏览";
        info.Text="打开照片或文件夹，也可以直接拖入窗口";
        AllowDrop=true;
        Drop+=(s,e)=>{var items=e.Data.GetData(DataFormats.FileDrop) as string[];if(items!=null && items.Length>0)OpenPath(items[0]);};
        stage.MouseWheel+=(s,e)=>{if(e.Delta!=0)Load(e.Delta<0?1:-1);};').Replace('Add(bar,"←"','Add(bar,"文件夹",()=>Choose(true));Add(bar,"打开",()=>Choose(false));
        Add(bar,"←"').Replace('Add(bar,"",Toggle','Add(bar,"色彩管理 [C]",Toggle').Replace('用 Windows 照片对比','系统照片').Replace('if(e.IsRepeat)return;switch(e.Key){','if(e.IsRepeat && e.Key!=Key.Left && e.Key!=Key.Right)return;switch(e.Key){
            case Key.O:Choose((Keyboard.Modifiers&ModifierKeys.Shift)!=0);break;').Replace('Loaded+=delegate {Load(0);};','Loaded+=delegate {if(initial!=null)OpenPath(initial);};')
$s=$s.Replace('if(args.Contains("--check"))','var decoder=new Decoder();
            if(args.Contains("--check"))').Replace('{ ReadPhoto(args[1],true);','{ decoder.ReadPhoto(args[1],true);').Replace('var paths=Directory.GetFiles(dir,"*.HEIC").OrderBy(x=>x).ToArray();
            if(paths.Length==0)throw new Exception("testmedia 中没有 HEIC");
            if(args.Contains("--test")){','if(args.Contains("--test")){
                var paths=Directory.GetFiles(dir,"*.HEIC").OrderBy(x=>x).ToArray();').Replace('var b=ReadPhoto(path,use)','var b=decoder.ReadPhoto(path,use)').Replace('                StopWorker();
                return 0;', '                decoder.StopWorker();
                return 0;').Replace('int start=0;if(args.Length>0)int.TryParse(args[0],out start);','string initial=args.Length>0 && args[0]!="0"?args[0]:Directory.Exists(dir)?dir:null;').Replace('new Viewer(paths,Math.Max(0,start)%paths.Length)','new Viewer(initial)')
Set-Content Viewer.cs $s -Encoding utf8BOM
