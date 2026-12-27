using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

[assembly: AssemblyTitle("拾光")]
[assembly: AssemblyProduct("拾光 · Lumera")]
[assembly: AssemblyVersion("3.1.1.0")]

static class Launcher {
    [STAThread]
    static int Main(string[] args) {
        try {
            var dir = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "程序");
            var viewer = Path.Combine(dir, "LumeraView.exe");
            var dotnet = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"dotnet\dotnet.exe");
            if (!File.Exists(viewer)) throw new FileNotFoundException("请将拾光.exe 和「程序」文件夹放在同一目录。");
            if (!File.Exists(dotnet)) throw new FileNotFoundException("需要安装 .NET 9 桌面运行时（x64）。");
            string target = "--home";
            if (args.Length > 0 && args[0] != "--home") {
                var path = Path.GetFullPath(args[0]);
                if (path.EndsWith(@"\")) path += ".";
                target = "\"" + path + "\"";
            }
            using (Process.Start(new ProcessStartInfo(dotnet, "exec \"" + viewer + "\" " + target) {
                WorkingDirectory = dir, UseShellExecute = false, CreateNoWindow = true
            })) {}
            return 0;
        } catch (Exception e) {
            MessageBox.Show(e.Message, "拾光", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
