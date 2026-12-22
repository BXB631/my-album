// 我的相册 · 安装程序 / 卸载程序
//
// 同一个源文件编译两个 exe（tools/pack.js 会做）：
//   csc /target:winexe /out:安装包.exe       /resource:payload.bin,payload.bin … MyAlbumSetup.cs
//   csc /target:winexe /out:MyAlbumUninstall.exe /define:UNINSTALL …            MyAlbumSetup.cs
//
// 为什么自己写而不用 Inno Setup：那台打包机上没装（也没网）。这个安装程序只依赖
// .NET Framework（Win10/11 自带），编译只需要系统自带的 csc。
//
// 载荷格式（payload.bin，由 tools/pack.js 生成，见那个文件里的说明）：
//   MYALBUM1\n
//   <条目数>\n
//   <相对路径 UTF-8>\t<字节数>\n   × N
//   \n
//   <把所有文件按上面顺序首尾相接、整段 raw deflate 压缩后的字节>
// 顺序读取即可，不需要随机访问，所以 C# 这边只用一个 DeflateStream。
//
// 默认装到 %USERPROFILE%\AppData\Local\Programs\我的相册（按用户，不弹 UAC）；
// 装到别处（比如 Program Files）时如果写不进去，会提示改用管理员身份运行。
//
// 命令行（自动化/排查用）：
//   /silent            静默安装（不显示界面）
//   /dir=<路径>        指定安装目录
//   /noshortcuts       不创建桌面和开始菜单快捷方式
//   /noregistry        不写"程序和功能"里的卸载项
//   /nolaunch          安装完成后不启动

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace MyAlbumSetup
{
    internal static class Program
    {
        private const string AppTitle = "我的相册";
        private const string AppExeName = "MyAlbum.exe";
        private const string UninstallExeName = "MyAlbumUninstall.exe";
        private const string RegistryKeyPath =
            @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\我的相册";
        private const string ShortcutName = "我的相册.lnk";

#if UNINSTALL
        private const string Mode = "uninstall";
#else
        private const string Mode = "install";
#endif

        private static string installDir = "";
        private static bool silent;
        private static bool noShortcuts;
        private static bool noRegistry;
        private static bool noLaunch;

        private static readonly List<Entry> entries = new List<Entry>();

        private sealed class Entry
        {
            public string RelativePath;
            public long Size;
        }

        [STAThread]
        private static void Main(string[] args)
        {
            ParseArguments(args);

            if (installDir.Length == 0)
            {
                installDir = Mode == "install" ? DefaultInstallDir() : "";
            }

            if (Mode == "uninstall")
            {
                RunUninstall();
                return;
            }

            if (silent)
            {
                try
                {
                    DoInstall(null, null);
                    Console.WriteLine("装好了：" + installDir);

                    Environment.ExitCode = 0;
                }
                catch (Exception error)
                {
                    Console.Error.WriteLine("安装失败：" + error.Message);
                    Environment.ExitCode = 1;
                }

                return;
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            using (var form = new SetupForm())
            {
                Application.Run(form);
            }
        }

        // --- 参数 -----------------------------------------------------------------

        private static void ParseArguments(string[] args)
        {
            foreach (string raw in args)
            {
                string argument = raw.Trim();
                string lower = argument.ToLowerInvariant();

                if (lower == "/silent" || lower == "-silent")
                {
                    silent = true;
                }
                else if (lower == "/noshortcuts")
                {
                    noShortcuts = true;
                }
                else if (lower == "/noregistry")
                {
                    noRegistry = true;
                }
                else if (lower == "/nolaunch")
                {
                    noLaunch = true;
                }
                else if (lower.StartsWith("/dir="))
                {
                    installDir = argument.Substring(5).Trim().Trim('"');
                }
            }
        }

        // --- 路径（注意：提权后 GetFolderPath 可能指向管理员的用户目录，
        //     所以优先用从父进程继承下来的环境变量） ------------------------------

        private static string DefaultInstallDir()
        {
            string profile = Environment.GetEnvironmentVariable("USERPROFILE");
            string localAppData = Environment.GetEnvironmentVariable("LOCALAPPDATA");

            if (!string.IsNullOrEmpty(profile))
            {
                return Path.Combine(profile, @"AppData\Local\Programs\" + AppTitle);
            }

            if (!string.IsNullOrEmpty(localAppData))
            {
                return Path.Combine(localAppData, @"Programs\" + AppTitle);
            }

            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                @"Programs\" + AppTitle);
        }

        private static string DesktopDir()
        {
            string profile = Environment.GetEnvironmentVariable("USERPROFILE");

            if (!string.IsNullOrEmpty(profile) && Directory.Exists(Path.Combine(profile, "Desktop")))
            {
                return Path.Combine(profile, "Desktop");
            }

            return Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
        }

        private static string StartMenuDir()
        {
            string appData = Environment.GetEnvironmentVariable("APPDATA");

            if (!string.IsNullOrEmpty(appData))
            {
                return Path.Combine(appData, @"Microsoft\Windows\Start Menu\Programs");
            }

            return Environment.GetFolderPath(Environment.SpecialFolder.Programs);
        }

        // --- 载荷读取 -------------------------------------------------------------

        private static Stream OpenPayload()
        {
            var assembly = Assembly.GetExecutingAssembly();

            foreach (string name in assembly.GetManifestResourceNames())
            {
                if (name.EndsWith("payload.bin", StringComparison.OrdinalIgnoreCase))
                {
                    return assembly.GetManifestResourceStream(name);
                }
            }

            throw new InvalidOperationException("安装包里没有找到载荷数据（payload.bin）");
        }

        private static string ReadHeaderLine(Stream stream)
        {
            var bytes = new List<byte>();
            int value;

            while ((value = stream.ReadByte()) >= 0)
            {
                if (value == (int)'\n')
                {
                    break;
                }

                if (value != (int)'\r')
                {
                    bytes.Add((byte)value);
                }
            }

            return Encoding.UTF8.GetString(bytes.ToArray());
        }

        private static void ReadManifest(Stream stream)
        {
            string magic = ReadHeaderLine(stream);

            if (magic != "MYALBUM1")
            {
                throw new InvalidOperationException("载荷格式不对（" + magic + "）");
            }

            int count;

            if (!int.TryParse(ReadHeaderLine(stream), out count))
            {
                throw new InvalidOperationException("载荷条目数读不出来");
            }

            for (int index = 0; index < count; index += 1)
            {
                string line = ReadHeaderLine(stream);
                int separator = line.LastIndexOf('\t');

                if (separator <= 0)
                {
                    throw new InvalidOperationException("载荷条目格式不对：" + line);
                }

                entries.Add(new Entry
                {
                    RelativePath = line.Substring(0, separator),
                    Size = long.Parse(line.Substring(separator + 1)),
                });
            }

            ReadHeaderLine(stream); // 空行 = 头结束
        }

        // --- 安装 -----------------------------------------------------------------

        private static void EnsureWritable(string target)
        {
            Directory.CreateDirectory(target);
            string probe = Path.Combine(target, ".my-album-write-test");

            File.WriteAllText(probe, "ok");
            File.Delete(probe);
        }

        private static void DoInstall(Action<int, int, string> progress, Action<string> status)
        {
            installDir = Path.GetFullPath(installDir).TrimEnd(Path.DirectorySeparatorChar);
            if (installDir.Length <= 2) throw new InvalidOperationException("请选择专用文件夹。");
            // 覆盖安装（升级/重装）时先把正在跑的相册关掉，否则 exe/node 被占用会写不进去
            if (Directory.Exists(installDir))
            {
                if (Directory.GetFileSystemEntries(installDir).Length > 0 &&
                    !(File.Exists(Path.Combine(installDir, "install.json")) &&
                      File.Exists(Path.Combine(installDir, UninstallExeName))))
                {
                    throw new InvalidOperationException("请选择空目录，或已有的我的相册安装目录。");
                }
                if (status != null)
                {
                    status("正在关掉正在运行的相册…");
                }

                KillRunningApp();
            }

            EnsureWritable(installDir);

            long extracted = 0;
            long total = 0;

            using (Stream payload = OpenPayload())
            {
                ReadManifest(payload);

                foreach (Entry entry in entries)
                {
                    total += entry.Size;
                }

                using (var deflate = new DeflateStream(payload, CompressionMode.Decompress))
                {
                    var buffer = new byte[64 * 1024];

                    for (int index = 0; index < entries.Count; index += 1)
                    {
                        Entry entry = entries[index];
                        string target = Path.Combine(installDir, entry.RelativePath);
                        string folder = Path.GetDirectoryName(target);

                        if (!string.IsNullOrEmpty(folder))
                        {
                            Directory.CreateDirectory(folder);
                        }

                        long remaining = entry.Size;

                        using (var output = new FileStream(target, FileMode.Create, FileAccess.Write))
                        {
                            while (remaining > 0)
                            {
                                int want = (int)Math.Min(buffer.Length, remaining);
                                int got = deflate.Read(buffer, 0, want);

                                if (got <= 0)
                                {
                                    throw new InvalidOperationException(
                                        "载荷数据不完整（" + entry.RelativePath + "）");
                                }

                                output.Write(buffer, 0, got);
                                remaining -= got;
                                extracted += got;
                            }
                        }

                        if (progress != null)
                        {
                            progress(index + 1, entries.Count, entry.RelativePath);
                        }
                    }
                }
            }

            // 缓存和索引目录先建出来，用户一眼能看到数据在哪
            Directory.CreateDirectory(Path.Combine(installDir, "cache"));
            Directory.CreateDirectory(Path.Combine(installDir, "data"));

            if (!noShortcuts)
            {
                if (status != null)
                {
                    status("正在创建快捷方式…");
                }

                CreateShortcut(Path.Combine(StartMenuDir(), ShortcutName),
                    Path.Combine(installDir, AppExeName), installDir);
                CreateShortcut(Path.Combine(DesktopDir(), ShortcutName),
                    Path.Combine(installDir, AppExeName), installDir);
            }

            if (!noRegistry)
            {
                if (status != null)
                {
                    status("正在登记卸载信息…");
                }

                WriteUninstallRegistry();
            }
        }

        private static void CreateShortcut(string linkPath, string targetPath, string workingDir)
        {
            try
            {
                string folder = Path.GetDirectoryName(linkPath);

                if (!string.IsNullOrEmpty(folder))
                {
                    Directory.CreateDirectory(folder);
                }

                object shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
                Type shellType = shell.GetType();
                object shortcut = shellType.InvokeMember("CreateShortcut",
                    BindingFlags.InvokeMethod, null, shell, new object[] { linkPath });

                Type shortcutType = shortcut.GetType();
                SetProperty(shortcutType, shortcut, "TargetPath", targetPath);
                SetProperty(shortcutType, shortcut, "WorkingDirectory", workingDir);
                SetProperty(shortcutType, shortcut, "IconLocation", targetPath);
                SetProperty(shortcutType, shortcut, "Description", AppTitle);
                shortcutType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
            }
            catch (Exception error)
            {
                throw new InvalidOperationException(
                    "创建快捷方式失败（" + linkPath + "）：" + error.Message);
            }
        }

        private static void SetProperty(Type type, object instance, string name, object value)
        {
            type.InvokeMember(name, BindingFlags.SetProperty, null, instance, new object[] { value });
        }

        private static void WriteUninstallRegistry()
        {
            try
            {
                string version = ReadInstalledVersion();

                using (RegistryKey key = Registry.CurrentUser.CreateSubKey(RegistryKeyPath))
                {
                    key.SetValue("DisplayName", AppTitle);
                    key.SetValue("DisplayVersion", version);
                    key.SetValue("Publisher", "My Album");
                    key.SetValue("InstallLocation", installDir);
                    key.SetValue("DisplayIcon", Path.Combine(installDir, AppExeName));
                    key.SetValue("UninstallString",
                        "\"" + Path.Combine(installDir, UninstallExeName) + "\"");
                    key.SetValue("QuietUninstallString",
                        "\"" + Path.Combine(installDir, UninstallExeName) + "\" /silent");
                    key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                    key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                }
            }
            catch (Exception error)
            {
                throw new InvalidOperationException(
                    "写卸载信息失败：" + error.Message);
            }
        }

        private static string ReadInstalledVersion()
        {
            try
            {
                string manifest = Path.Combine(installDir, "install.json");

                if (File.Exists(manifest))
                {
                    string text = File.ReadAllText(manifest, Encoding.UTF8);
                    var match = System.Text.RegularExpressions.Regex.Match(
                        text, "\"version\"\\s*:\\s*\"([^\"]+)\"");

                    if (match.Success)
                    {
                        return match.Groups[1].Value;
                    }
                }
            }
            catch
            {
            }

            return "2.0.0";
        }

        // --- 卸载 -----------------------------------------------------------------

        private static void RunUninstall()
        {
            // 只卸载本程序所在的副本，忽略外部传入的目标路径。
            installDir = Path.GetDirectoryName(Application.ExecutablePath);
            if (!File.Exists(Path.Combine(installDir, "install.json")) ||
                !File.Exists(Path.Combine(installDir, AppExeName)))
            {
                Environment.ExitCode = 1;
                return;
            }

            if (!silent)
            {
                DialogResult answer = MessageBox.Show(
                    "确定要卸载" + AppTitle + "吗？\r\n\r\n" +
                    "安装目录（包括缓存和索引）：\r\n" + installDir + "\r\n\r\n" +
                    "将删除 app、runtime、cache、data 目录，请先移出自行放入的文件。",
                    AppTitle + " · 卸载",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Warning);

                if (answer != DialogResult.Yes)
                {
                    return;
                }
            }

            try
            {
                KillRunningApp();
                if (!noShortcuts) RemoveShortcuts();

                if (!noRegistry)
                {
                    try
                    {
                        using (var key = Registry.CurrentUser.OpenSubKey(RegistryKeyPath))
                        {
                            if (key != null && string.Equals(key.GetValue("InstallLocation") as string,
                                installDir, StringComparison.OrdinalIgnoreCase))
                            {
                                Registry.CurrentUser.DeleteSubKeyTree(RegistryKeyPath, false);
                            }
                        }
                    }
                    catch
                    {
                        // 没权限删就算了
                    }
                }

                ScheduleDirectoryRemoval(installDir);

                if (silent)
                {
                    Console.WriteLine("卸载完成：" + installDir);
                }
                else
                {
                    MessageBox.Show(
                        AppTitle + " 已卸载。\r\n\r\n（缓存和索引已一并删除）",
                        AppTitle,
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Information);
                }
            }
            catch (Exception error)
            {
                if (silent)
                {
                    Console.Error.WriteLine("卸载失败：" + error.Message);
                    Environment.ExitCode = 1;
                }
                else
                {
                    MessageBox.Show("卸载时出错：" + error.Message, AppTitle,
                        MessageBoxButtons.OK, MessageBoxIcon.Error);
                }
            }
        }

        private static void KillRunningApp()
        {
            string root = installDir.TrimEnd('\\') + "\\";

            foreach (string name in new[] { "MyAlbum", "node" })
            {
                foreach (Process process in Process.GetProcessesByName(name))
                {
                    try
                    {
                        string path = process.MainModule.FileName;

                        if (path.StartsWith(root, StringComparison.OrdinalIgnoreCase))
                        {
                            process.Kill();
                            process.WaitForExit(4000);
                        }
                    }
                    catch
                    {
                        // 拿不到别的进程的路径就跳过（不是我们的就不动它）
                    }
                }
            }
        }

        private static void RemoveShortcuts()
        {
            foreach (string link in new[]
            {
                Path.Combine(StartMenuDir(), ShortcutName),
                Path.Combine(DesktopDir(), ShortcutName),
            })
            {
                try
                {
                    if (File.Exists(link))
                    {
                        File.Delete(link);
                    }
                }
                catch
                {
                }
            }
        }

        // 只清理应用的目录。根目录有其他文件时保留它们和目录本身。
        private static void ScheduleDirectoryRemoval(string target)
        {
            foreach (string name in new[] { "app", "runtime", "cache", "data" })
            {
                string folder = Path.Combine(target, name);
                if (Directory.Exists(folder)) Directory.Delete(folder, true);
            }
            File.Delete(Path.Combine(target, AppExeName));
            File.Delete(Path.Combine(target, "install.json"));

            // 卸载器正在运行，延迟删除自身。最后仅尝试移除空目录。
            var info = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "cmd.exe"));
            info.WorkingDirectory = Environment.SystemDirectory;
            info.CreateNoWindow = true;
            info.UseShellExecute = false;
            info.EnvironmentVariables["ALBUM_DIR"] = target;
            info.Arguments = "/d /v:off /c ping -n 3 127.0.0.1 > nul & " +
                "del /q \"%ALBUM_DIR%\\MyAlbumUninstall.exe\" & rmdir \"%ALBUM_DIR%\"";
            Process.Start(info);
        }

        // --- 安装界面 -------------------------------------------------------------

        private sealed class SetupForm : Form
        {
            private readonly TextBox dirBox;
            private readonly CheckBox desktopBox;
            private readonly CheckBox launchBox;
            private readonly ProgressBar progress;
            private readonly Label status;
            private readonly Button installButton;
            private readonly Button cancelButton;
            private bool finished;

            public SetupForm()
            {
                Text = AppTitle + " 安装程序";
                ClientSize = new Size(520, 250);
                FormBorderStyle = FormBorderStyle.FixedDialog;
                MaximizeBox = false;
                MinimizeBox = false;
                StartPosition = FormStartPosition.CenterScreen;

                var heading = new Label();
                heading.Text = "把" + AppTitle + "装到这台电脑上";
                heading.Font = new Font(FontFamily.GenericSansSerif, 11f, FontStyle.Bold);
                heading.SetBounds(16, 14, 480, 26);

                var note = new Label();
                note.Text = "自包含（自带 Node 运行时），不需要预装任何东西。\r\n" +
                            "仅为当前用户安装，请选择可写的相册专用目录。\r\n" +
                            "缓存和索引会放在安装目录里，卸载时一起删除。";
                note.SetBounds(16, 44, 480, 54);

                var dirLabel = new Label();
                dirLabel.Text = "安装到：";
                dirLabel.SetBounds(16, 92, 60, 22);

                dirBox = new TextBox();
                dirBox.Text = DefaultInstallDir();
                dirBox.SetBounds(80, 90, 350, 24);

                var browse = new Button();
                browse.Text = "浏览…";
                browse.SetBounds(438, 89, 70, 26);
                browse.Click += delegate { BrowseForFolder(); };

                desktopBox = new CheckBox();
                desktopBox.Text = "创建桌面快捷方式";
                desktopBox.Checked = true;
                desktopBox.SetBounds(80, 122, 220, 24);

                launchBox = new CheckBox();
                launchBox.Text = "安装完成后启动";
                launchBox.Checked = true;
                launchBox.SetBounds(300, 122, 200, 24);

                progress = new ProgressBar();
                progress.SetBounds(80, 156, 428, 18);
                progress.Minimum = 0;
                progress.Maximum = 100;

                status = new Label();
                status.Text = "准备好后点「安装」开始。";
                status.SetBounds(80, 178, 428, 20);

                installButton = new Button();
                installButton.Text = "安装";
                installButton.SetBounds(340, 206, 80, 30);
                installButton.Click += delegate { StartInstall(); };

                cancelButton = new Button();
                cancelButton.Text = "取消";
                cancelButton.SetBounds(428, 206, 80, 30);
                cancelButton.Click += delegate { Close(); };

                Controls.Add(heading);
                Controls.Add(note);
                Controls.Add(dirLabel);
                Controls.Add(dirBox);
                Controls.Add(browse);
                Controls.Add(desktopBox);
                Controls.Add(launchBox);
                Controls.Add(progress);
                Controls.Add(status);
                Controls.Add(installButton);
                Controls.Add(cancelButton);
            }

            private void BrowseForFolder()
            {
                using (var dialog = new FolderBrowserDialog())
                {
                    dialog.Description = "选择安装位置";
                    dialog.SelectedPath = dirBox.Text;

                    if (dialog.ShowDialog(this) == DialogResult.OK)
                    {
                        dirBox.Text = dialog.SelectedPath;
                    }
                }
            }

            private void StartInstall()
            {
                installDir = dirBox.Text.Trim();
                noShortcuts = !desktopBox.Checked;
                noLaunch = !launchBox.Checked;

                if (installDir.Length == 0)
                {
                    MessageBox.Show("请先选择安装目录。", AppTitle);
                    return;
                }

                if (installDir.StartsWith(Environment.GetFolderPath(
                        Environment.SpecialFolder.Windows), StringComparison.OrdinalIgnoreCase))
                {
                    MessageBox.Show("不要装到 Windows 目录里，换个位置吧。", AppTitle);
                    return;
                }

                installButton.Enabled = false;
                cancelButton.Enabled = false;

                string failure = null;

                try
                {
                    DoInstall(
                        delegate(int done, int total, string name)
                        {
                            progress.Value = Math.Min(100, (int)(done * 100L / Math.Max(1, total)));
                            status.Text = "正在安装：" + name;
                            Application.DoEvents();
                        },
                        delegate(string text)
                        {
                            status.Text = text;
                            Application.DoEvents();
                        });
                }
                catch (Exception error)
                {
                    failure = error.Message;
                }

                if (failure != null)
                {
                    installButton.Enabled = true;
                    cancelButton.Enabled = true;
                    progress.Value = 0;
                    status.Text = "安装失败。";
                    MessageBox.Show(
                        "安装失败：" + failure + "\r\n\r\n" +
                        "如果是因为目录写不进去，换一个目录，或者右键安装包选「以管理员身份运行」。",
                        AppTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return;
                }

                finished = true;
                progress.Value = 100;
                status.Text = "安装完成。";
                Application.DoEvents();

                if (!noLaunch)
                {
                    LaunchApp();
                }

                MessageBox.Show(
                    AppTitle + " 装好了。\r\n\r\n" +
                    "安装目录：" + installDir + "\r\n" +
                    "缓存和索引也在里面（cache、data）。\r\n\r\n" +
                    "在相册里点「选择照片文件夹」。关闭最后一个窗口后，服务将在约 8 秒后退出。",
                    AppTitle, MessageBoxButtons.OK, MessageBoxIcon.Information);

                Close();
            }

            private void LaunchApp()
            {
                try
                {
                    var info = new ProcessStartInfo(Path.Combine(installDir, AppExeName));
                    info.UseShellExecute = true;
                    info.WorkingDirectory = installDir;
                    Process.Start(info);
                }
                catch
                {
                }
            }

            protected override void OnFormClosing(FormClosingEventArgs e)
            {
                if (!finished && !installButton.Enabled)
                {
                    e.Cancel = true;
                }

                base.OnFormClosing(e);
            }
        }
    }
}