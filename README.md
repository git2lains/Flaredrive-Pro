# FlareDrive-Pro

基于 Cloudflare Pages 和 R2 对象存储构建的私有云网盘。R2 免费套餐包含[每月 10GB 存储空间、100 万次 A 类写操作以及 1000 万次 B 类读操作](https://developers.cloudflare.com/r2/platform/pricing/)。

本项目基于 [longern/FlareDrive](https://github.com/longern/FlareDrive) 进行深度增强，在全面汉化与暗色毛玻璃 UI 美化的基础上，新增了 Web 端会话认证、`/center` 多用户控制中心、目录隔离与 RFC 4331 存储配额、自定义分享弹窗以及更完善的 WebDAV 兼容性。喜欢的话别忘了给原作者也点个 Star 哦😘

原版：

![18](public/doc/18.png)

本项目：

![02](public/doc/02.png)

## 原项目功能

- 上传 / 下载 / 删除 / 重命名 / 分享文件
- WebDAV 客户端支持
- 拖拽上传与多选批量操作
- 创建文件夹与在线笔记本
- 当前目录文件搜索
- 图片 / MP4 / PDF 缩略图预览

## 本项目新增与改进

### 界面与交互体验
- **全量汉化与视觉重构**：全面中文化界面，采用暗色背景与毛玻璃拟态（Glassmorphism）MUI 主题设计
- **排序与视图优化**：修复并新增按名称、时间、文件大小、类型的正反排序，优化网格 / 列表双视图排布
- **自定义分享链接弹窗**：将浏览器原生分享替换为自定义暗色弹窗，支持选择**自定义时长**（按天 / 小时设定，默认 7 天）或**永久有效**并一键复制直链
- **Web 端并发上传**：支持网页端多线程队列上传（默认 5 线程并发），大文件自动分片上传（单分片 100MB）并展示实时进度

### 认证、权限与多用户控制中心
- **Web 端独立登录与注销**：网盘首页集成现代化登录页面与退出登录功能（基于 HMAC-SHA256 签名的 7 天有效期 `HttpOnly` Cookie），替代浏览器原生 Basic Auth 弹窗；顶部栏实时展示当前用户、只读徽标与配额占用
- **多用户控制中心（`/center`）**：
  - **零外部数据库依赖**：用户数据以 AES-256-GCM 密文存储于 R2（`_$flaredrive$/system/users.enc`），密码使用 PBKDF2-HMAC-SHA256 哈希
  - **权限与目录隔离**：支持创建/编辑/启停用户、重置密码、`admin` / `user` 角色划分、`RW`（读写）/ `RO`（只读）权限控制以及 `rootPath` 根目录隔离
  - **RFC 4331 存储配额**：支持按 MB / GB / 不限设置单用户配额，实时统计已用空间并在超限时拦截写入（返回 `507 Insufficient Storage`），支持一键全量/单用户空间重新校准
  - **隐蔽入口设计**：前台界面不暴露控制中心入口链接，管理员需手动访问 `/center` 进入后台
- **安全加固**：
  - 支持接入 Cloudflare Turnstile 人机验证（同时覆盖前台网盘登录与 `/center` 后台登录）
  - 内置 IP 登录失败速率限制（5 分钟内失败 10 次触发锁定）及 CSRF 请求头校验
  - 下载/分享链接采用 27 字符紧凑 `HMAC-SHA256` 掩码签名参数（`s`），内置无状态掩码过期时间戳（在读取 R2 前内存拦截过期链接），完全隐藏用户名、有效期、文件体积与时间戳并绑定路径防篡改；支持通过环境变量 `SHARE_SALT` 一键吊销全站历史分享链接
  - 针对 HTML、SVG、XML、JS 等潜在可执行脚本类文件响应自动附加 `Content-Security-Policy: sandbox`、`X-Content-Type-Options: nosniff` 及 `Content-Disposition: attachment`，防范存储型 XSS

### WebDAV 协议增强
- **Windows 与第三方客户端兼容**：完善 Windows 资源管理器网络驱动器挂载及主流 WebDAV 客户端支持
- **双路径路由与原生 CORS**：同时支持 `https://<你的域名>/webdav` 与根路径 `https://<你的域名>/` 接入；服务端原生支持浏览器 CORS 跨域直连（可通过 `WEBDAV_CORS_ORIGIN` 自定义允许来源）
- **R2 元数据与流式上传修复**：规范化 `Content-Length`、`ETag`、`Last-Modified` 等对象元数据响应头，修复未知长度流式 `PUT` 在 Cloudflare R2 下触发 500 错误的问题，并自动兼容多种 R2 存储桶绑定名称检测

## 前置要求

- 一个已开通 R2 服务的 Cloudflare 账号

🔐 R2 的开通可以通过 PayPal 绑定银联卡完成

## 部署指南

完整图文部署步骤请参考：[部署指南 (Deploy.md)](public/doc/Deploy.md)

### 绑定与环境变量说明

部署到 Cloudflare Pages 后，需在 **设置 → 绑定** 中绑定 R2 存储桶（推荐变量名为 `BUCKET`），并在 **设置 → 环境变量** 中按需配置以下变量：

| 变量名称 | 说明 | 默认值 / 示例 | 是否必填 |
| :--- | :--- | :--- | :--- |
| `WEBDAV_USERNAME` | 初始超级管理员用户名（也是 R2 用户库初始化管理员） | 如 `admin` | 是 |
| `WEBDAV_PASSWORD` | 初始超级管理员密码（未单独设置 `AUTH_SECRET` 时同时用于主密钥派生） | 强密码 | 是 |
| `AUTH_SECRET` | 独立的加密与会话签名主密钥（用于 AES-256-GCM 与 HMAC-SHA256；配置后修改管理员密码不会导致已有用户库解密失效） | 随机高强度字符串 | 否 |
| `SHARE_SALT` | 独立的分享链接签名与掩码盐值；修改该值可一键吊销全站历史分享链接，且不影响用户库解密与现有登录会话；未配置时自动基于主密钥派生 | 随机高强度字符串 | 否 |
| `WEBDAV_PUBLIC_READ` | 设为 `1` 时开启公开只读访问，未登录访客可浏览与下载文件 | `1` | 否 |
| `WEBDAV_CORS_ORIGIN` | 自定义 WebDAV 响应头 `Access-Control-Allow-Origin` 允许的源 | `*` | 否 |
| `TURNSTILE_SITE_KEY` | Cloudflare Turnstile 站点公钥（与 `TURNSTILE_SECRET_KEY` 同时配置时启用登录人机验证） | `0x4AAA...` | 否 |
| `TURNSTILE_SECRET_KEY` | Cloudflare Turnstile 服务端密钥 | `0x4AAA...` | 否 |

> ⚠️ 请勿在 Cloudflare R2 控制台开启存储桶本身的公开写入权限，否则存储资源可能被恶意刷爆。

## 进阶配置

### 自定义访问域名

切换到 Cloudflare Pages 项目首页的「自定义域」进行配置。自定义的域名通常需要几分钟生效，最长可能需要 48 小时。

![15](public/doc/15.png)

### 访问多用户控制中心

由于前台网盘页面已移除控制中心入口，如需管理子账号、隔离目录（`rootPath`）、读写权限或存储配额，请在浏览器手动访问：

```text
https://<你的域名>/center
```

使用环境变量配置的管理员账号密码（或控制中心内其他 `admin` 角色账号）即可登录。

### 挂载到 Windows 上访问

1. 打开资源管理器，右键选择「映射网络驱动器」。

![16](public/doc/16.png)

2. 填写信息并确保两个选项都已勾选。

![17](public/doc/17.png)

3. 点击完成后输入在环境变量或 `/center` 中设置的账号密码即可。挂载后可直接在「此电脑」上进行文件管理。

### 调用 WebDAV

你可以使用任何支持 WebDAV 协议的客户端来访问你的文件。

- 接口地址同时支持 `https://<你的域名>/webdav` 与根地址 `https://<你的域名>/`。
- 用户名和密码使用你在环境变量中设置（或在 `/center` 中创建）的账号密码；若账号配置了 `rootPath`，WebDAV 访问也会自动隔离在该目录下。
- 服务端已原生支持浏览器 CORS 跨域直连：对接 `Serverless-Ledger` 等纯前端 Web 应用时，直接填写域名或 `/webdav` 地址即可通信，**无需**开启 CORS 跨域代理转发。

⚠️ 注意：由于 Cloudflare Workers 的限制，标准 WebDAV 协议单次请求不支持上传大文件（≥128MB）。如需上传大文件，请直接通过网页端（支持分片上传）或 S3 Browser 等第三方 S3 客户端进行上传。

## 致谢

- [longern 的 FlareDrive 原始项目](https://github.com/longern/FlareDrive)
- [Gemini 3.1 Pro Preview](https://aistudio.google.com/)

## 作者主页

- 个人网站：[https://git2lains.github.io/personal-site](https://git2lains.github.io/personal-site)
