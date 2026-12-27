using System;
using System.IO;
using System.Runtime.InteropServices;
using Microsoft.Win32;

// Short-lived STA process, independent of the viewer's popup and WebView2 dispatcher.
static class LumeraShell {
    [DllImport("shell32.dll",CharSet=CharSet.Unicode,ExactSpelling=true)]
    static extern int SHParseDisplayName(string name,IntPtr context,out IntPtr pidl,uint attributes,IntPtr result);
    [DllImport("shell32.dll",ExactSpelling=true)]
    static extern IntPtr ILFindLastID(IntPtr pidl);
    [DllImport("shell32.dll",ExactSpelling=true)]
    static extern int SHOpenFolderAndSelectItems(IntPtr folder,uint count,ref IntPtr child,uint flags);
    static void RevealFile(string path){
        IntPtr folder=IntPtr.Zero,file=IntPtr.Zero;
        try{
            Marshal.ThrowExceptionForHR(SHParseDisplayName(Path.GetDirectoryName(path),IntPtr.Zero,out folder,0,IntPtr.Zero));
            Marshal.ThrowExceptionForHR(SHParseDisplayName(path,IntPtr.Zero,out file,0,IntPtr.Zero));
            var child=ILFindLastID(file);
            Marshal.ThrowExceptionForHR(SHOpenFolderAndSelectItems(folder,1,ref child,0));
        }finally{
            Marshal.FreeCoTaskMem(file);
            Marshal.FreeCoTaskMem(folder);
        }
    }

    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
    struct ShellInfo {
        public int size,mask;
        public IntPtr window;
        public string verb,file,parameters,directory;
        public int show;
        public IntPtr instance,idList;
        public string className;
        public IntPtr classKey;
        public uint hotKey;
        public IntPtr icon,process;
    }
    [DllImport("shell32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern bool ShellExecuteEx(ref ShellInfo info);

    static string PhotosHandler(string file){
        using(var choices=Registry.ClassesRoot.OpenSubKey(Path.GetExtension(file)+@"\OpenWithProgids")){
            if(choices==null)return null;
            foreach(string id in choices.GetValueNames()){
                if(!id.StartsWith("AppX",StringComparison.OrdinalIgnoreCase))continue;
                using(var app=Registry.ClassesRoot.OpenSubKey(id+@"\Application")){
                    if(app!=null && String.Equals(app.GetValue("AppUserModelID") as string,
                        "Microsoft.Windows.Photos_8wekyb3d8bbwe!App",StringComparison.OrdinalIgnoreCase))return id;
                }
            }
        }
        return null;
    }

    internal static int Run(string action,string file){
        try{
            var path=Path.GetFullPath(file);
            if(!File.Exists(path))return 2;
            if(action=="reveal"){RevealFile(path);return 0;}
            if(action!="system" && action!="photos")return 87;
            const int NoAsync=0x100,NoUI=0x400,ClassName=1;
            var info=new ShellInfo{size=Marshal.SizeOf(typeof(ShellInfo)),mask=NoAsync|NoUI,
                verb="open",file=path,directory=Path.GetDirectoryName(path),show=1};
            if(action=="photos"){
                info.className=PhotosHandler(path);
                if(info.className==null)return 1155;
                info.mask|=ClassName;
            }
            if(ShellExecuteEx(ref info))return 0;
            int error=Marshal.GetLastWin32Error();
            return error==0?31:error;
        }catch(Exception e){return e.HResult;}
    }
}
