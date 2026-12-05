# 存储适配器

契约及注册表位于 `src/services/storage.ts`。`StorageProvider` 描述能力标识以及可选上传、分享、可用性、容量和删除接口。当前只实现 `local` 和 `manual`。

```ts
registerProvider({
  id: 'my-provider',
  name: '我的平台',
  type: 'cloud',
  supportsUpload: false,
  supportsDirectDownload: true,
  supportsShareLink: false,
  async getDownloadUrl(location) {
    return { url: safeUrl(location.url), kind: 'direct' };
  },
});
```

新增平台必须使用稳定的适配器 ID，不能把 Book 绑定平台。任何迁移只更新 Location，不重建书籍、文件指纹或阅读记录。相同指纹可以同时存在于本地、NAS 和多个网盘。

当前手工资源通过通用适配器打开用户提供的网址；新增自动化平台时，应显式保存适配器 ID、选择匹配适配器，并补充对应的能力与权限界面。上传方法未实现时不得显示上传成功。统一接口支持 AbortSignal 和进度，实际断点续传需由具体适配器实现。

本地适配器读取 `bindings` 中经过授权的句柄；授权失效时要求用户重新选文件，并核对完整指纹。兼容选择模式只保留当前页面的 File 引用，不复制文件本体。

分享网址直接跳转，直链交给浏览器，不代理、抓取验证码或绕过平台登录。跨域失败只代表无法在当前浏览器检查，不代表资源失效。原始文件删除方法属于独立危险操作，未来启用时必须单独授权。

Access Key、Secret、永久令牌及网盘密码不得打包进前端或提交公开仓库。当前 Location.password 仅用于用户主动登记的分享提取码，它仍属于私人数据，导出资源清单和备份时应妥善保管。
