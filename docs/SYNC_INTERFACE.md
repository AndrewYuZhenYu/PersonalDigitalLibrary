# 元数据同步实现

Firebase 已接入，使用 Firebase Authentication 邮箱账号与 Cloud Firestore。具体配置和操作见 [Firebase 多端同步](FIREBASE_SYNC.md)。

`src/services/sync-core.ts` 负责稳定内容 SHA-256、三方比较、墓碑和冲突计划。`src/services/firebase-client.ts` 负责账号、增量读取、Firestore 事务写入、变更通知和封面缩略图。`src/stores/sync.ts` 负责本地游标、已同步内容指纹、账号绑定、事务应用、周期重试和界面状态。

每条远端记录以 `users/{uid}/library/{table}~{uuid}` 存储，带 `serverUpdatedAt`；客户端用包含边界的时间游标分页读取，避免同一毫秒的记录遗漏。空记录代表永久删除墓碑。当前同步范围为 Book、Edition、LibraryFile、Location、Category、Device、ReadingList；浏览器设置、扫描缓存、文件句柄、原始文件、审计日志及快照留在本地。封面缩略图单独位于 `users/{uid}/covers/{coverId}`。

拉取后先检验完整关系图，再在单个 Dexie 事务内应用云端记录与游标。推送前 Firestore 事务会读取当前文档并比较预期指纹；并发修改导致中断，下一次同步转为人工冲突。已提交的推送按批次推进本地指纹，网络故障时可以重试。不同账号的本地书库不会自动混合。

`MetadataSyncProvider` 和 `syncProviders` 仍保留在 `src/services/storage.ts`，供其他后端实现类似协议。Firebase 使用独立适配器，因为完整记录事务、封面和认证生命周期超出了旧的 `pushChanges` / `pullChanges` 最小接口。
