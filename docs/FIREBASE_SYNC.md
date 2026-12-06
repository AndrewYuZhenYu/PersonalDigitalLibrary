# Firebase 多端同步

Firebase 连接是可选的；不登录时应用继续只使用本地 IndexedDB。当前构建已预配置 Firebase Web 项目 `personaldigitallibrary-71d3f`。同步范围为**馆藏元数据和封面缩略图**，不上传 PDF/EPUB 等电子书原文件。

## 准备项目

1. 打开 [Firebase 控制台](https://console.firebase.google.com/)中的 `personaldigitallibrary-71d3f` 项目。应用源码已包含该 Web 应用的公开项目标识，无需在每台设备重新输入配置。若要改用其他项目，可在设置页覆盖 `apiKey`、`authDomain`、`projectId`、`appId`；“使用预设项目”可恢复本项目配置。不要复制服务账号私钥。
2. 在 Authentication → Sign-in method 中启用 **Email/Password**。
3. 创建 Cloud Firestore 数据库。正式使用前，将仓库根目录 [`firestore.rules`](../firestore.rules) 的内容发布到 Firestore Rules。该规则仅允许已登录用户访问自己的 `users/{uid}` 数据，默认拒绝其他路径。建议使用独立项目；如果项目已有其他应用，先合并规则，避免覆盖其访问规则。
4. 如使用 Firebase CLI，可在已登录 CLI 后运行 `npx firebase-tools deploy --only firestore:rules --project <你的项目 ID>`；也可在控制台手动粘贴规则并发布。本仓库的 `firebase.json` 仅部署规则，不改变 GitHub Pages 托管。
5. 打开应用“设置中心 → Firebase 多端同步”，注册或登录。第二台设备打开同一网站，登录**同一账号**。

GitHub Pages 的公开网页源码包含 Firebase Web SDK 和公开 Web 项目标识；在设置页切换项目后，覆盖配置存储在该浏览器的 localStorage。账号密码仅交给 Firebase Authentication，不保存在应用设置或仓库中。建议在 Firebase 控制台按实际站点设置授权域名与应用安全策略。

## 同步行为

- 首次连接会比较本机和云端；空白设备下载云端书库，已有书库上传本地记录或合并云端记录。若两端存在不同内容的同一 UUID，会要求逐条选择。
- 在线时每两分钟检查一次；其他设备提交后，Firestore 变更通知也会触发检查。用户可随时点击“立即同步”。离线编辑继续保存在本地，联网后再试。
- 仅读取上次游标之后的云端记录。每条记录使用内容 SHA-256 判断修改；推送时使用 Firestore 事务核对云端版本，避免静默覆盖并发修改。冲突选择绑定两端内容指纹；若选择期间记录又变，需重新选择。
- 书籍、版本、文件指纹、存储位置、分类、设备和书单会同步。阅读状态与笔记属于书籍记录，因此也会同步。回收站状态通过 `deletedAt` 同步；永久删除通过云端墓碑同步。
- 本地文件位置的设备 ID 与相对路径会同步，供设备比较使用。另一台设备不会因此获得文件读取权限；需要在该设备重新选择相同文件并核对指纹，或使用已经登记的远程资源链接。
- 封面在云端保存为压缩后的 JPEG 缩略图（或小体积的原 PNG/JPEG/WebP）；原图仍留在首次上传设备。若封面无法转换，元数据已同步，设置页会显示封面错误供重试。
- 首次封面同步会分批检查云端并显示已处理数量、上传和接收数量及百分比。每小批完成后保存进度；网络中断或单张封面失败时，重新同步会跳过已完成的封面。单次封面操作超过 30 秒会报错，方便检查网络后重试。
- 扫描缓存、文件句柄、浏览器外观偏好、操作历史、数据库快照和电子书原文件保持本地。下载资源中的地址与提取码属于存储位置记录，会上传到你的 Firebase 项目。

## 冲突、账号和恢复

如果两端都修改了同一记录，同步暂停并列出冲突。选择“保留本地”会上传本机版本；“采用云端”会更新本机版本。先备份再处理重要冲突。不同设备独立导入了相同 SHA-256 文件但生成不同文件 UUID 时，完整性校验可能阻止合并；请先在一台设备整理或通过设备索引合并，再重试。

此浏览器首次同步后会绑定 Firebase 项目与账号。切换账号需要在设置页明确确认本地书库复制到新账号，防止意外上传到其他账号。退出登录不删除本地馆藏或云端数据。“恢复初始状态”会退出登录并清空本地书库，云端数据保留，下次登录可重新下载。

同步不替代外部备份。仍建议定期导出含封面的 ZIP 备份。备份和快照不会转移 Firebase 登录、账号绑定与同步游标；但登录状态下恢复馆藏后，恢复产生的变化会在下次同步时影响云端。Firebase 项目管理员可访问云端馆藏；当前实现没有端到端加密。Firestore 用量与价格按你的 Firebase 项目计划计算。大量首次上传会产生相应读写操作。

## 排错

- **未启用登录 / 无效密钥**：核对 Web 配置、Authentication Email/Password 开关。
- **permission-denied**：确认已发布本仓库的 Firestore Rules，登录账号与数据路径中的 UID 一致。
- **离线**：本地编辑仍可继续，恢复网络后点击“立即同步”。
- **记录过大**：单条元数据最多约 700 KB；精简异常长的简介或备注后重试。Firestore 官方单文档上限为 1 MiB。
- **提示“封面待恢复”**：说明书籍记录已同步，但其中一些封面 ID 在本机和云端都没有图片。先在原浏览器点击“检查本地可找回的封面”，可从数据库快照或书籍变更记录中按同一本书找回旧图片；此操作只补图片，不覆盖书籍资料。找不到时，可用原 EPUB/PDF 文件重新扫描并开启“提取元数据与封面”，已有书籍的缺失封面会被补齐。恢复后点击“立即同步”。不要先清空浏览器数据。
- **合并完整性失败**：通常是相同 SHA-256 被两台设备分别登记为不同文件 ID，或云端记录引用不一致；同步不会写入半份书库，可先导出备份并整理冲突。

参考：[Firebase Authentication 邮箱登录](https://firebase.google.com/docs/auth/web/password-auth)、[Firestore 事务](https://firebase.google.com/docs/firestore/manage-data/transactions)、[安全规则](https://firebase.google.com/docs/firestore/security/rules-conditions)、[Firestore 用量](https://firebase.google.com/docs/firestore/quotas)。
