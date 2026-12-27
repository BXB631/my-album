# 拾光 Lumera 3.0

Windows 本地照片与视频查看器。此仓库保存 3.0 开发快照，独立于后续 Rust 项目。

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
