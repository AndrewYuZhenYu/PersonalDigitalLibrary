# 元数据同步扩展

`MetadataSyncProvider` 和 `syncProviders` 位于 `src/services/storage.ts`。当前没有接入云端同步，也没有自动认证、云端数据库或网络上传。

同步范围是 Book、Edition、文件指纹、Category、Location、书单、阅读状态、设置和变更记录；不默认包含电子书本体、FileSystemHandle 或本地绝对路径。

适配器可提供 `authenticate`、`pushChanges`、`pullChanges(cursor)`、`getRemoteVersion`、`resolveConflict` 及 `getSyncStatus`。新增实现应先通过 UUID 与修订号识别实体，再进行字段或记录级冲突处理。`deviceId` 表示操作来源，不能把不同设备的相同文件误当成待删除冗余。

建议同步协议：

1. 持久化远端游标及成功提交的本地变更序号。
2. 推送去重的变更，包括 deletedAt 墓碑。
3. 拉取增量，校验 schemaVersion、引用、URL 和 SHA-256 唯一性。
4. 对双方更新显式显示冲突，不以客户端时钟直接决定胜者。
5. 一个本地事务应用已解决变更，成功后再推进游标。
6. 断网、认证失效与冲突均不能影响本地馆藏管理。

当前导入备份的“保留本地 / 采用备份”是人工导入策略，不冒充自动云端冲突协议。未来 Firebase、WebDAV、GitHub 私有仓库或自定义 REST API 可使用同一契约，具体认证和权限由适配器负责。
