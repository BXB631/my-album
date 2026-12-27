# 拾光 Lumera 3.0.1

Windows 本地照片与视频查看器。此分支维护 3.0 桌面版，独立于后续 Rust 项目。

## 3.0.1 更新

- 从大图返回图库时保留全屏。滚轮缩放后也能直接切换到 100%。
- 扫描进度移至底部状态栏，地图、空状态和预览控件统一使用图库主题。
- 缓存管理页可查看各文件夹的索引估算占用并单独清理。清理全部缓存时保留索引。
- 缩略图悬停时不再弹出文件名。右键菜单和大图菜单支持用系统默认应用打开原文件、在资源管理器中定位文件。

- [开发和测试说明](开发/重写约定.md)
- [界面设计](开发/docs/DESIGN.md)
- [构建脚本](开发/build.ps1)

## 本地准备

源码快照不含安装包、用户图库、数据库、缓存或第三方运行环境。旧文档中的 202607 是本地测试样本。

1. 在 Windows x64 安装 .NET 9 Desktop Runtime、WebView2 Runtime，准备构建脚本所需的 .NET Framework 编译器。将 WebView2 SDK 1.0.2903.40 的 lib/net462 放到 开发/sdk/lib/net462，将运行所需的 Core、Wpf 和 x64 WebView2Loader DLL 放到 程序 目录。
2. 将 Node.js 24 的 node.exe 放到 程序/runtime，在 程序/gallery 运行 npm install。
3. 在 程序 目录准备 libmpv-2.dll 和 ffmpeg.exe。原环境还包含 程序/gallery/picker/MyAlbumPicker.exe。发布前需核对第三方依赖及许可。
4. 在 开发 目录用 PowerShell 执行 .\build.ps1，完成后从根目录打开 拾光.exe。

以上根据原开发环境整理，尚未在全新机器验证。

[3.0 分支开发交接](开发/docs/HANDOFF.md)
