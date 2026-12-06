# 藏书室 · 个人数字图书馆

一个可部署到 GitHub Pages 的 Vue 3 + TypeScript 静态应用。书籍、出版版本、唯一文件和存储位置彼此独立；馆藏保存在浏览器 IndexedDB，不要求登录或配置任何云服务。

## 本地运行

需要 Node.js 24（建议 24.15 或更新版本）和 npm。

```sh
npm ci
npm run dev
```

访问终端显示的本机地址。生产构建与预览：

```sh
npm run build
npm run preview
```

## 已实现功能

- 本地数据库、UUID、修订号、软删除、变更记录与完整性检查。
- 书籍新增、编辑、收藏、标签、多分类、多个出版版本、真实指纹文件登记、文件质量编辑与回收站、多存储资源。
- 封面网格、详细列表、可选字段及可调整列宽的表格、分类分组；列表使用虚拟窗口，封面按可见记录加载。
- 多关键词、中文、ISBN、作者、简介、备注、文件名、SHA-256、路径和资源平台搜索。Fuse 索引在独立 Worker 中构建；高级筛选、拼音排序、搜索高亮及历史。
- 多级分类增删改、父级调整、拖拽、顺序调整、合并；删除分类只迁移书籍归属。
- 本地目录递归扫描、多文件选择、文件和文件夹拖放、目录兼容选择；路径保留、忽略规则、目录分类映射。
- hash-wasm 增量 SHA-256、后台 Worker、1～16 MB 分块、进度、暂停、继续、取消、审核和扫描报告。
- 基于设备、书库标识、路径、大小和修改时间的增量缓存；可强制重新读取全部内容。
- PDF 首页封面、文档标题、作者、页数、目录与首页文字层检测；EPUB OPF 标题、作者、ISBN、语言、出版社、日期、简介与封面解析。自动识别均可审核。
- 精确文件复用、同名不同内容冲突、标准化同书名人工审核、书籍合并保留所有版本与文件、忽略结果。
- 设备登记、独立 JSON 索引导入导出、两设备 SHA-256 差异、异路径同内容与同名冲突、CSV 差异清单。
- 多下载资源登记、链接编辑、提取码、有效期、手工状态、任意平台、资源筛选、批量状态修改及导出。
- CSV、JSON、XLSX、TXT 和 Tab 分隔文本批量资源导入，预览匹配与人工选择，不覆盖已有链接。
- 动态统计：书籍、版本、文件、位置、去重与登记容量、链接覆盖、分类、格式及格式容量、11 个容量区间、设备容量、平台、12 个月趋势、阅读状态。
- 阅读状态、进度、页码、评分、备注笔记、独立书单；书籍和单独资源的回收站恢复。
- JSON 完整管理数据备份、含封面的 ZIP 备份、选择数据表恢复、合并冲突策略、覆盖前快照与快照恢复。
- 按当前筛选或所选馆藏导出 CSV、XLSX（含资源表）、TXT、按分类的 Markdown。
- 深浅色与系统主题、字体与封面大小、显示密度、可折叠及调整宽度的侧栏、移动端抽屉、键盘快捷键、书籍右键菜单。
- 生产构建的应用离线缓存与 PWA 清单；GitHub Actions 测试和 Pages 部署。
- 可选 Firebase Authentication + Cloud Firestore 多端同步：增量记录、人工冲突处理、删除墓碑、封面缩略图；不上传原始电子书。

## 数据与备份

数据首先位于当前浏览器、当前网站来源的 `personal-digital-library` IndexedDB 中。不同浏览器、不同域名、`localhost` 与 `127.0.0.1` 的本地数据库不相通。可选 Firebase 同步连接同一账号的设备；未登录时网站公开托管不会公开你的馆藏。

本地文件不会被复制进数据库，也不会上传。启用 Firebase 后会上传文件指纹、登记的路径与资源链接等元数据，不上传电子书原文件。支持 File System Access API 的浏览器可以保存读取句柄；再次读取仍可能要求授权。普通文件选择、拖放和目录兼容模式仅在当前页面保留文件引用。刷新后，点击打开文件会要求重选并核对真实 SHA-256；已有元数据始终可用。

请在“备份与恢复”定期导出 JSON 或 ZIP，并保存到独立磁盘。JSON 不包含封面二进制，ZIP 包含封面；两者均不包含电子书文件或文件句柄。浏览器可能清理本地数据，同浏览器快照不能替代外部备份。覆盖与重置前会自动保留快照；快照含封面，可在设置中心恢复。

## 部署到 GitHub Pages

1. 将源码放入 GitHub 仓库的 `main` 分支。
2. 仓库 Settings → Pages → Source 选择 **GitHub Actions**。
3. 推送代码，或手动运行 `Verify and deploy GitHub Pages` 工作流。

工作流先运行单元测试和浏览器测试，再构建部署。普通仓库自动设置 `BASE_PATH=/<仓库名>/`，`<用户名>.github.io` 仓库使用 `/`。页面使用 Hash Router，可刷新 `/#/library` 等路径。默认相对 base 也支持普通静态服务器。不要直接双击 `dist/index.html`，应使用 HTTP / HTTPS 静态服务。

手动指定子路径构建：

```powershell
$env:BASE_PATH='/your-repository/'
npm run build
```

部署工作流本身不会推送私人书库。应用缓存只缓存公开构建资源，不缓存下载链接目标或原始书籍。

## 可选 Firebase 多端同步

默认已预配置 Firebase Web 项目 `personaldigitallibrary-71d3f`。在该项目启用邮箱密码登录与 Cloud Firestore，并发布仓库中的 [`firestore.rules`](firestore.rules) 后，可到“设置中心 → Firebase 多端同步”注册或登录；其他设备打开同一网站并登录同一账号即可同步。设置页仍可填写其他项目的 Web 配置作为本机覆盖。详细步骤、同步范围、冲突和费用边界见 [Firebase 多端同步指南](docs/FIREBASE_SYNC.md)。不登录时应用仍可完全本地使用。

## 浏览器兼容性

推荐当前稳定版 Chrome 或 Edge。目录句柄需要 HTTPS 或 localhost、安全上下文以及用户授权。Firefox、Safari、iPhone 和部分 Android 浏览器提供普通文件与 `webkitdirectory` 降级（以浏览器实际能力为准）；不能持久访问任意本地目录。

需要 IndexedDB、Web Workers、WebAssembly、Blob 和现代 JavaScript 支持。无痕模式、存储禁用或低磁盘空间可能阻止持久化。PWA 仅在生产构建的 HTTPS / localhost 下启用，首次完整联网缓存后可离线打开。具体安装入口由浏览器决定。

## 验证

```sh
npm run typecheck
npm test
npx playwright install chromium
npm run test:e2e
npm run build
```

Windows 也可以使用已安装的 Edge：

```powershell
$env:PLAYWRIGHT_CHANNEL='msedge'
npm run test:e2e
```

测试使用 fake-indexeddb 或 Playwright 独立浏览器上下文，不接触正式书库。浏览器测试生成真实小型 PDF 和 EPUB，并在独立上下文生成 50,000 条元数据记录验证受限 DOM 及后台搜索。性能结果及适用范围见 [测试说明](docs/TESTING.md)。

## 扩展与维护

- [系统架构](docs/ARCHITECTURE.md)
- [数据模型](docs/DATA_MODEL.md)
- [存储适配器](docs/STORAGE_PROVIDER.md)
- [元数据同步接口](docs/SYNC_INTERFACE.md)
- [Firebase 多端同步](docs/FIREBASE_SYNC.md)
- [使用指南](docs/USER_GUIDE.md)
- [当前限制与路线](docs/ROADMAP.md)

## 当前边界

Firebase 元数据与封面缩略图同步需要用户自己的项目配置；原始电子书云上传仍未接入。下载资源可用性由用户标记，不因浏览器跨域失败自动判定失效。阅读使用本地文件打开或资源跳转；应用内完整 PDF / EPUB 阅读器、正文全文索引、高级相似度模型和自动存储迁移尚未实现。

扫描采用逐文件哈希限制内存。PDF / EPUB 大于 128 MB 时跳过元数据解析，仍分块计算完整指纹。PDF 文字层检测只检查首页，不能代表全书。元数据解析失败不阻止登记。大型书库和 ZIP/XLSX 元数据备份仍受浏览器可用内存及配额约束，不宣称对所有设备有相同性能。
