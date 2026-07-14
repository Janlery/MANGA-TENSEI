# 漫画转生 Manga Tensei

**中文** | [English](README.en.md)

**这是一个支持漫画浏览器之间数据同步文件互相转换的项目——轻松实现不同系统、不同软件之间的备份文件转换,让你数据备份无忧自在。**

换手机、换系统、换漫画 App,你的书架不必从零开始:把旧 App 导出的备份文件丢进网页,选好目标格式,点一下转换——漫画库带着完整的分类、章节和阅读进度"转生"到新 App,前世记忆一点不丢。

**在线使用 → https://janlery.github.io/MANGA-TENSEI/**

## 界面预览

| 初始界面 | 加载备份后 | 转换完成后 |
| :---: | :---: | :---: |
| ![初始界面](docs/screenshots/screenshot-initial.png) | ![加载备份后](docs/screenshots/screenshot-loaded.png) | ![转换完成后](docs/screenshots/screenshot-converted.png) |

> 英文界面预览: ![English UI](docs/screenshots/screenshot-english.png)

## 它能做什么

不同漫画 App 的备份格式互不相通:安卓上的 Mihon 用 protobuf,iOS 上的 Aidoku 用 plist,Tachimanga 里装着 SQLite 数据库……本项目做的就是漫画备份格式转换,把它们翻译成彼此的语言。

**转换时保留:** 漫画库 · 分类 · 章节列表 · 已读状态 · 阅读进度 · 阅读历史 · 图源信息

无论是把 Tachimanga 备份转成 Aidoku、把 Aidoku 备份转回 Mihon,还是 Tachiyomi 各分支之间的备份互转,都只是拖一下文件的事;Paperback(`.pas4`)和 Mangayomi(`.backup`)的备份也能读入,转成上面任意可写的格式,漫画书架搬家就这么简单。

## 使用方法(三步)

1. **导出备份** —— 在旧 App 的设置里导出备份文件
2. **拖入网页** —— 打开 [漫画转生](https://janlery.github.io/manga-tensei/),把文件丢进对话气泡;格式自动识别,并显示漫画/章节/进度统计
3. **转换下载** —— 选好目标格式,点"转换并下载",把生成的文件导入新 App

界面支持中文 / English 一键切换,手机浏览器可直接使用。

## 常见问题

**转换后新 App 里能继续在线更新吗?**
跨家族转换(如 Mihon → Aidoku)会保留原图源名称和漫画 URL——只要新 App 里装有对应图源的插件/扩展,即可继续联网更新;没有对应图源时,库和阅读记录依然完整保留。

**我的备份文件安全吗?**
安全。本项目是纯静态网页,没有后端服务器,解析和转换全部发生在你的浏览器里。断网状态下加载完页面后同样可以使用。

**Tachi 各分支之间会丢数据吗?**
分支间(Mihon ↔ SY ↔ J2K ↔ Yokai ↔ Neko)采用 protobuf 对象直通转换,共有字段(含追踪服务、阅读历史)全部保留,仅分支独有字段(如 SY 的元数据、Neko 的合并漫画)会被丢弃。

## 技术实现

纯前端 TypeScript,零框架、零后端:

- [protobufjs](https://github.com/protobufjs/protobuf.js) 运行时解析五份 Tachiyomi 系 `.proto` schema
- [sql.js](https://github.com/sql-js/sql.js)(SQLite WASM,按需加载)读写 Tachimanga 数据库,64 位图源 ID 经文本 CAST 往返,无精度丢失
- [fflate](https://github.com/101arrowz/fflate) 处理 gzip / zip 容器
- UI 为黑白漫画风:分镜面板、可交互对话气泡、网点与速度线

## 本地开发

```bash
npm install
npm run dev       # 开发服务器
npm run build     # 构建到 dist/
npm run preview   # 预览构建产物
```

推送到 `main` 分支后,GitHub Actions 会自动构建并发布到 GitHub Pages(首次需在仓库 Settings → Pages 将 Source 设为 GitHub Actions)。

## English

See **[README.en.md](README.en.md)** for the English documentation.

## 致谢

本项目参考了 [getBoolean/manga_backup_converter](https://github.com/getBoolean/manga_backup_converter)。

## 许可 License

[MIT](LICENSE)
