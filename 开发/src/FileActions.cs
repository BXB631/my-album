using System;
using System.IO;
using System.Diagnostics;
using System.ComponentModel;
using System.Threading.Tasks;

partial class Viewer {
    static Task LaunchFile(string path,string action){
        return Task.Run(()=>{
            if(!File.Exists(path))throw new FileNotFoundException();
            if(action!="system" && action!="photos" && action!="reveal")throw new ArgumentException();
            var start=new ProcessStartInfo(Process.GetCurrentProcess().MainModule.FileName){
                UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=Environment.SystemDirectory,
                Arguments="exec \""+typeof(Viewer).Assembly.Location+"\" --file-action "+action+" \""+path+"\""
            };
            using(var process=Process.Start(start)){
                if(!process.WaitForExit(15000))throw new TimeoutException();
                int code=process.ExitCode;
                if(code!=0)throw new Win32Exception((code & 0xffff0000)==0x80070000 ? code & 0xffff : code);
            }
        });
    }

    static string FileActionError(string action,Exception error){
        if(error is FileNotFoundException)return "原始文件不存在或无法访问";
        if(error is TimeoutException)return "等待 Windows 响应超时";
        var native=error as Win32Exception;
        var name=action=="reveal"?"定位文件":action=="photos"?"Windows 照片打开":"系统打开";
        if(native==null)return name+"失败："+error.Message;
        if(native.NativeErrorCode==5)return name+"失败：Windows 拒绝了桌面操作，请检查拾光的运行权限 (5)";
        if(native.NativeErrorCode==1155)return action=="photos"?"Windows 照片未注册此格式，请检查照片应用":"此文件类型没有默认应用";
        return name+"失败："+native.Message+" ("+native.NativeErrorCode+")";
    }
    async void OpenSource(string action){
        try{
            if(action!="reveal" && videoPath!=null && opened && !paused)ToggleVideo();
            await LaunchFile(videoPath??displayed,action);
        }catch(Exception e){if(!closed)Notice(FileActionError(action,e));}
    }

    async void GalleryFileAction(string message){
        var parts=message.Split(':');
        if(parts.Length!=3 || (parts[1]!="reveal" && parts[1]!="system"))return;
        string result="ok";
        try{
            // Only resolve IDs that are in the active library, never a path supplied by the page.
            using(var client=Client()){
                var path=await client.DownloadStringTaskAsync(origin+"/api/desktop/file?id="+Uri.EscapeDataString(parts[2]));
                if(closed)return;
                await LaunchFile(path,parts[1]);
            }
        }catch(Exception e){result=FileActionError(parts[1],e);}
        if(!closed)home.CoreWebView2.PostWebMessageAsString("file-result:"+result);
    }
}
