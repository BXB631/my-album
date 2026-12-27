# 拾光 3.0 分支开发交接

维护对象是 [BXB631/my-album 的 lumera-3.0 分支](https://github.com/BXB631/my-album/tree/lumera-3.0)，本文按代码快照 `21f3f2d` 整理。下文路径从分支根目录算起。

## 接手先看

继续维护 Windows 桌面版，沿用 C# WPF、WebView2 和 Node.js。旧版 2.1.0 供交互对照，保持原样。独立 Rust 项目的 v0.0.1 版本号和迁移计划不适用于本分支。

已有本地环境时，双击根目录的 `拾光.exe` 进入图库，也可拖入文件或文件夹。刚从 GitHub 下载时没有可执行文件，先按 [README](../../README.md) 准备运行环境。新建工作目录可用以下命令。

```powershell
git clone --single-branch --branch lumera-3.0 https://github.com/BXB631/my-album.git Lumera-3.0
Set-Location Lumera-3.0
# 按 README 放好依赖后执行
.\开发\build.ps1
.\拾光.exe
```

修改 C# 前先看 [构建脚本](../build.ps1)。它显式列出源文件，新增文件要同步加入。编译使用 .NET Framework 的 csc，启动器通过 x64 dotnet exec 运行 `程序/LumeraView.exe`。修改网页或服务脚本后退出测试实例再启动，确保加载了新脚本。

## 遇到问题从哪里查

下表的 C# 文件位于 `开发/src`，网页和服务路径相对 `程序/gallery`。

| 现象 | 首先检查 |
| --- | --- |
| 双击无响应、图库白屏 | Launcher.cs → Viewer.cs → Home.cs。确认 dotnet、WebView2 和 程序/runtime/node.exe 可启动，再看 desktop.js 和 server.js |
| 图库布局、按钮、标题栏异常 | public/index.html、app.js、lumera.css、window.css、window.js。仍有 styles.css 和兼容预览，先确认实际生效的样式和入口 |
| 滚动黑块、旧图覆盖、缩略图反复生成 | public/photo-stream.js 的可视行与请求队列 → server.js → lib/media-jobs.js、media-cache.js。分别记录排队、命中、解码和回填耗时 |
| 筛选后翻页顺序错误、实况 MOV 重复 | lib/library-index.js、asset-index.js、gallery-view.js 与 ViewerPage.cs。核对筛选、排序、分页边界和配对标记 |
| 大图模糊、颜色偏差、切换闪黑 | Viewer.cs 里查预览、原图解码与替换。图库 HEIC 另查 lib/heic-*.js，先区分缩略图、兼容预览和原生大图 |
| 视频封面与播放色彩不同 | 封面查 lib/video-poster.js 和 video-color.js，播放查 Video.cs、VideoSurface.cs 和 libmpv，实况查 Live.cs |
| 胶片栏、边缘唤出、全屏 | Filmstrip.cs、ViewerEdges.cs、ViewerDesign.cs。图库窗口还要检查 Home.cs 和 public/window.js |
| 设置或缓存路径不一致 | Preferences.cs、public/preferences.js、lib/settings.js、lib/app-paths.js，核对 Home.cs 传给服务的环境变量 |

## 本地数据边界

- Home.cs 给服务指定默认样片位置，按原工作区布局指向相邻的 `我的相册/testmedia/202607`。新机器可在图库选择自己的测试目录。更换目录不会自动满足写死样片名的测试。
- `程序/data` 保存用户数据，含 libraries.sqlite 和 webview 系列配置目录。迁移前关闭应用并备份整个 data。冷缓存测试用隔离副本，保留用户索引和设置。
- 图库缓存通常在 `程序/cache/gallery`，排查时核对 MY_ALBUM_CACHE_DIR。优先用设置页管理缓存。提交前检查 git status，排除照片、视频、数据库、日志、截图、缓存和运行环境。

## 回归顺序

从分支根目录运行以下两项，无需私人图库。

```powershell
.\程序\runtime\node.exe .\开发\bench\rows-geometry.js
.\程序\runtime\node.exe .\开发\bench\cache-queue.js
```

本次交接复跑通过。前者覆盖 7848 次行相交检查、单日十万项布局和方向边界，后者检查冷加载占位、可见项回访和资源版本变化。十万项是布局模拟，不能据此推断真实十万张照片的加载速度。

有样片环境时先打开图库完成索引，再按 [重写约定](../重写约定.md) 从开发目录运行混合浏览、主页和视频颜色测试。bench/index-pages.js 还依赖已有的程序/data/libraries.sqlite。记录样本数量、冷暖缓存、缩放比例和具体复现步骤。

1. 图库按最早在前开始，排序按钮默认中性，倒序才用金色。快速滚动再反向，停下检查空白、错图和重复请求。比较首次与再次打开的耗时、缓存字节数。
2. 从筛选结果进入大图，连续切换横竖幅、2400 万像素 HEIC、PNG、JPG。检查预览被正确原图替换，100% 下对照 Windows 照片看肤色、高光和暗部。返回后保留筛选与滚动位置。
3. 同名实况 MOV 不单独出现，悬停静音预览，L 键播放，翻页停止。普通视频可混排，核对 SDR、HDR 封面和首帧，留意快速翻页后的残留声音。
4. 中央移动不唤出控件，上下边缘独立显示，离开约 1.5 秒淡出。画布滚轮锚定缩放，放大后左键平移，胶片栏滚轮翻页，B 隐藏或恢复。F11 切换全屏，Esc 分层退出。

## 建议接下来的工作

1. **先验证干净安装。** 在不依赖原工作区的 Windows x64 环境复建，检查默认目录不存在时的选库流程、文件夹选择器、HEIC 解码和视频依赖。发布前核对第三方许可。
2. **复测窗口边界。** 历史反馈包括最大化后滚动条进入标题栏、透明任务栏下查看器和图库表现不同。分别测试普通、最大化、F11 和恢复窗口，覆盖不同 DPI。当前是否仍可复现待确认。
3. **用实测决定性能改动。** 分开测首张可见时间、原图就绪时间、快速反向滚动的过期请求和磁盘增长。优先修可视项等待、重复解码和过期结果回填，保持缓存预算、原图分辨率及色彩管理。
4. **地图留作独立功能。** 已有 map 页面和城市查询文件，完整体验待验收。先核对入口、定位数据和返回图库状态，再确定范围。

视觉参考 [设计文档](DESIGN.md)。保留石墨灰与香槟金、紧凑胶片栏和轻量工具栏，界面避免常驻操作说明。历史规划与实际行为有出入时，先复现并记录差异。
