using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Threading;
partial class Viewer {
    static PairResult WaitPair(Task<PairResult> t){
        if(!t.IsCompleted){
            var loop=new DispatcherFrame();
            t.GetAwaiter().OnCompleted(()=>loop.Continue=false);
            Dispatcher.PushFrame(loop);
        }
        return t.GetAwaiter().GetResult();
    }
    public static void Verify(){
        var all=Directory.GetFiles(@"..\..\我的相册\testmedia\202607");
        var links=Pair(all);
        var mixed=MixedList(all,links);
        var movies=mixed.Where(IsVideo).ToArray();
        if(links.Count!=1077 || mixed.Length!=2336 || movies.Length!=54 ||
           movies.Intersect(links.Values,StringComparer.OrdinalIgnoreCase).Any())throw new Exception("mixed count");
        Console.WriteLine("202607: "+mixed.Length+" items, "+movies.Length+" independent videos, "+links.Count+" companions");
        var sample=new[]{"a.heic","a.Mov","b.jpg","b_HEVC.mov","c.avi","d.mp4","e.m4v","f.MKV","g.WebM","h.mov"};
        if(MixedList(sample,Pair(sample)).Length!=8)throw new Exception("case, extension or suffix");
        System.Threading.SynchronizationContext.SetSynchronizationContext(new DispatcherSynchronizationContext(Dispatcher.CurrentDispatcher));
        var v=new Viewer(null);
        var dir=Path.Combine("bench",Guid.NewGuid().ToString());
        Directory.CreateDirectory(dir);
        var image=Path.Combine(dir,"test.HEIC");
        var video=Path.Combine(dir,"test.MOV");
        try{
            var a=Guid.NewGuid().ToString();
            var b=Guid.NewGuid().ToString();
            var key="com.apple.quicktime.content.identifier ";
            File.WriteAllText(image,a);
            File.WriteAllText(video,key+a);
            v.pairs=Pair(new[]{image,video});
            v.files=MixedList(new[]{image,video},v.pairs);
            var first=v.PairFor(image);
            if(WaitPair(first)==null || first!=v.PairFor(image))throw new Exception("cache miss");
            File.WriteAllText(video,key+b+" ");
            var second=v.PairFor(image);
            if(WaitPair(second)!=null || first==second || v.files.Length!=2 || v.files[1]!=video || v.pairs.Count!=0)throw new Exception("mismatch restoration");
            File.WriteAllText(image,b+" ");
            v.pairs=Pair(new[]{image,video});
            if(WaitPair(v.PairFor(image))==null)throw new Exception("stale image");
            Console.WriteLine("Pair cache, mismatch restoration and rescan checks passed");
        }finally{File.Delete(image);File.Delete(video);Directory.Delete(dir);}
    }
}
class VerifyPair { [STAThread] static void Main(){Viewer.Verify();} }

