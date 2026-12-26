using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Threading.Tasks;

partial class Viewer {
    sealed class ViewerPage {
        public int start,total,selected;
        public string token;
        public string[] items,thumbs;
        public readonly HashSet<string> stars=new HashSet<string>();
        public readonly Dictionary<string,string> links=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        public bool Contains(int i){return i>=start && i<start+items.Length;}
    }
    ViewerPage page;
    Task<ViewerPage> nextPage;
    int pageCenter;
    int ItemCount {get{return page==null ? files.Length : page.total;}}
    string FileAt(int i){
        if(page!=null)return page.Contains(i)?page.items[i-page.start]:null;
        return i>=0 && i<files.Length?files[i]:null;
    }
    string ThumbAt(int i){
        return page!=null && page.Contains(i)?page.thumbs[i-page.start]:null;
    }
    async Task<ViewerPage> ReadPage(string query){
        using(var client=Client()){
            var data=await client.DownloadStringTaskAsync(origin+"/api/desktop/list?"+query).ConfigureAwait(false);
            var lines=data.Split('\n');
            var meta=lines[0].Split(':');
            var result=new ViewerPage{
                selected=int.Parse(meta[0]),total=int.Parse(meta[1]),start=int.Parse(meta[2]),token=meta[3],
                items=new string[lines.Length-1],thumbs=new string[lines.Length-1]
            };
            if(!result.Contains(result.selected) || result.items.Length>96 ||
                result.start<0 || result.start+result.items.Length>result.total)throw new IOException("照片列表已更新");
            for(int i=0;i<result.items.Length;i++){
                var row=lines[i+1].Split(':');
                string path=result.items[i]=DecodePath(row[0]);
                if(row[1].Length>0)result.links[path]=DecodePath(row[1]);
                if(row[2]=="1")result.stars.Add(path);
                result.thumbs[i]=row[3];
            }
            return result;
        }
    }
    void InstallPage(ViewerPage value){
        if(page!=null && value.token==page.token){
            foreach(var path in page.items){
                if(favorites.Contains(path))value.stars.Add(path);
                else value.stars.Remove(path);
            }
            value.stars.IntersectWith(value.items);
            foreach(var path in pairCache.Keys.Where(p=>!value.links.ContainsKey(p)).ToArray())pairCache.Remove(path);
        }else pairCache.Clear();
        page=value;
        pairs=value.links;
        favorites=value.stars;
        files=value.items;
    }
    void ResetPages(){
        page=null;nextPage=null;
    }
    async Task<bool> ReadAround(int target,int move=0){
        var previous=page;
        if(previous==null)return false;
        if(nextPage==null || Math.Abs(pageCenter-target)>24){
            pageCenter=target;
            nextPage=ReadPage("token="+Uri.EscapeDataString(page.token)+"&center="+target);
        }
        var pending=nextPage;
        try{
            var value=await pending;
            if(page==previous && pending==nextPage && value.token==previous.token &&
                value.total==previous.total && (value.Contains(index) || (move!=0 && move==navigation))){
                InstallPage(value);UpdateFilm();
            }
            return page!=null && page.token==previous.token && page.Contains(target);
        }catch(Exception){return false;}
        finally{if(nextPage==pending)nextPage=null;}
    }
    async void PreloadPage(){
        if(page==null || nextPage!=null)return;
        var end=page.start+page.items.Length;
        if(direction>0 ? end<page.total && end-index<=22 : page.start>0 && index-page.start<22){
            int target=index;
            if(await ReadAround(target) && target==index && !OnHome && !closed && burst<2)Plan(direction);
        }
    }
}
