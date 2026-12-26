using System;
using System.Collections.Generic;
using System.IO;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Interop;
using System.Windows.Media;
using Microsoft.Web.WebView2.Core;

partial class Viewer {
    void ApplyPalette(string text){
        var colors=text.Split(',');
        var brushes=new[]{ink,dim,gold,panel,baseColor,line,hover};
        if(colors.Length!=brushes.Length)return;
        for(int i=0;i<colors.Length;i++){
            if(!Regex.IsMatch(colors[i],"^#[0-9a-fA-F]{6}$"))return;
        }
        for(int i=0;i<colors.Length;i++){
            var b=(SolidColorBrush)brushes[i];
            if(!b.IsFrozen)b.Color=(Color)ColorConverter.ConvertFromString(colors[i]);
        }
    }

    static long BrowserBytes(string folder){
        var cache=Path.Combine(folder,@"EBWebView\Default\Cache\Cache_Data");
        if(!Directory.Exists(cache))return 0;
        long total=0;
        foreach(var file in new DirectoryInfo(cache).EnumerateFiles()){
            try{total+=file.Length;}catch(IOException){}
        }
        return total;
    }
    async Task ClearOtherProfile(string folder){
        using(File.Open(Path.Combine(folder,"lumera.lock"),FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None)){
            var env=await CoreWebView2Environment.CreateAsync(null,folder);
            if(closed)return;
            var temp=await env.CreateCoreWebView2ControllerAsync(new WindowInteropHelper(this).Handle);
            try{
                temp.IsVisible=false;
                await temp.CoreWebView2.Profile.ClearBrowsingDataAsync(CoreWebView2BrowsingDataKinds.DiskCache);
            }finally{temp.Close();}
        }
    }
    bool inspectingCache;
    async void BrowserCache(bool clear){
        if(inspectingCache)return;
        inspectingCache=true;
        int failed=0;
        long total=0;
        try{
            var core=home.CoreWebView2;
            string active=Path.GetFullPath(core.Environment.UserDataFolder).TrimEnd('\\');
            var folders=new List<string>{active};
            if(String.IsNullOrEmpty(Environment.GetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER"))){
                foreach(var dir in new DirectoryInfo(Path.GetDirectoryName(active)).GetDirectories("webview*")){
                    if(!Regex.IsMatch(dir.Name,@"^webview(-\d+)?$") || (dir.Attributes&FileAttributes.ReparsePoint)!=0)continue;
                    if(!String.Equals(active,dir.FullName,StringComparison.OrdinalIgnoreCase))folders.Add(dir.FullName);
                }
            }
            foreach(var folder in folders){
                if(closed)return;
                if(clear){
                    try{
                        if(folder==active)await core.Profile.ClearBrowsingDataAsync(CoreWebView2BrowsingDataKinds.DiskCache);
                        else if(Directory.Exists(Path.Combine(folder,@"EBWebView\Default\Cache")))await ClearOtherProfile(folder);
                    }catch(Exception){failed++;}
                }
                try{total+=await Task.Run(()=>BrowserBytes(folder));}
                catch(Exception){failed++;}
            }
        }catch(Exception){failed++;}
        finally{
            inspectingCache=false;
            if(!closed)home.CoreWebView2.PostWebMessageAsString("cache:"+total+":"+failed);
        }
    }
}
