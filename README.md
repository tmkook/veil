<div align="center">

<img src="src/assets/veil-icon.png" width="84" height="84" alt="Veil" />

# Veil

一个轻量级本地指纹浏览器工作台，每个窗口均拥有独立的设备指纹、代理配置与本地持久化登录态，适用于多账号隔离、自动化采集测试与远程任务编排。

</div>

[下载最新版](https://github.com/tmkook/veil/releases/latest) · [提交问题](https://github.com/tmkook/veil/issues) · [贡献与发布](CONTRIBUTING.md) · [MIT 许可证](LICENSE)

## 快速开始

| 平台 | 安装 | 数据目录 |
| --- | --- | --- |
| macOS · Apple Silicon | 解压 arm64 包，将 Veil.app 移入“应用程序”后启动 | `~/Library/Application Support/Veil` |
| Windows · x64 | 运行 [Veil-Setup.exe](https://github.com/tmkook/veil/releases/latest/download/Veil-Setup.exe)，安装后从开始菜单启动 | `%LOCALAPPDATA%\Veil` |

下载后按[安装说明](.github/RELEASE.md)核对 SHA-256。默认构建未经 Apple 公证或 Windows 代码签名。

**版本升级**　在“设置 → 关于我们”点击“检查更新”，发现新版后点击“立即更新”。请先保存编辑、关闭浏览器窗口并等待任务完成。应用会下载并验证更新，安装后自动重启。Windows 更新期间请保持终端打开。

1. 启动 Veil，在设置中选择并安装浏览器内核。发布包不含第三方内核。
2. 新建窗口，选择设备和内核，按需填写代理与起始网址，保存并打开。
3. 关闭后重新打开同一窗口即可继续使用本地登录态。

在「设置 → 通用设置 → 下载加速」选择节点，默认不加速，修改后自动保存。Veil 下载 GitHub 上的应用更新包、内核包和公开脚本时共用此设置。版本检查、签名清单和带凭据或查询参数的链接保持直连，缺少 SHA-256 的内核包也直连。第三方节点会收到下载地址和请求 IP，请只使用可信节点，并在授权前检查导入的脚本。

配置目录可能含登录态、代理密码和远程服务器授权参数。请妥善保管，升级前退出应用并备份。只连接可信的远程服务，只运行审阅过的脚本。请在获得授权的环境中测试。

## 从源码运行

安装 [package.json](package.json) 中 `packageManager` 指定版本的 [Bun](https://bun.sh/)，然后执行

```sh
git clone https://github.com/tmkook/veil.git
cd veil
bun install --frozen-lockfile
bun run check
bun run start
```

打开 http://127.0.0.1:4321 。源码模式默认将数据保存在 `.data/`，可用 `PROFILE_ROOT` 和 `PORT` 修改目录和端口。

### 常用命令

| 命令 | 用途 |
| --- | --- |
| `bun run dev` | 开发模式，监听源码变化并重启 |
| `bun run start` | 启动本地服务 |
| `bun run check` | 类型检查与自动化测试 |
| `bun run remote` | 启动远程控制测试台 |
| `bun run build` | 按当前系统构建到 `dist/` |
| `bun run clean` | 清空 `dist/`，保留 `.data/` |
| `bun run release` | 递增版本、检查、提交版本文件并推送到 GitHub，触发[正式发布](CONTRIBUTING.md#维护者发布流程) |

本地构建支持 Apple Silicon Mac（需安装 Xcode）和 Windows x64。macOS 生成应用和 ZIP，Windows 生成便携目录。GitHub Actions 在发布时打包 Windows 安装程序。第三方依赖和内核遵循各自许可证。

## 自动化脚本规范

在“设置 → 自动脚本”中导入 JavaScript，审核代码并保存。脚本由独立的 Bun 进程以当前用户权限运行，可读写文件、使用网络和启动进程。**没有脚本沙箱。** 已连接的控制端可以调用授权脚本并传入参数。不要把外部参数直接当作命令或代码执行。未授权的脚本需要在本机审核并保存。

脚本正文是异步函数体，可以使用 `await` 和 `return`，加载模块用 `await import(...)`。按下表在文件头声明元数据。

| 指令 | 必填 | 说明 |
|---|---|---|
| `@uuid` | 是 | 3–64 位唯一标识（`[a-z0-9][a-z0-9_-]*`），编辑时不可变更 |
| `@name` | 是 | 显示名称（不可重名） |
| `@author` | 是 | 作者名 |
| `@version` | 是 | 语义化版本号（如 `1.0.0`） |
| `@description` | 否 | 脚本说明 |
| `@timeout` | 否 | 超时毫秒数，默认 `30000`（范围 `1000`–`120000`） |
| `@inputs` / `@schema` | 否 | 单行 JSON 参数定义，自动生成运行表单并做类型/范围校验 |

### 使用 Playwright

`await launch({ headless, closeAfter })` 返回当前配置下的 Playwright Page。通过 `page.context()` 和 `page.context().browser()` 访问上下文和浏览器。已有窗口会为脚本创建新标签页。需要关闭脚本页时传入 `closeAfter: true`。脚本也可直接操作原标签页，请注意保存未提交的内容。

全局参数包括 `playwright`（playwright-core）、`profile`、`params`、`log` 和 `warn`。直接用 `playwright.chromium.launch()` 等方式启动的浏览器由脚本自行配置和关闭，不继承 Veil 的窗口配置，也不会自动安装浏览器。脚本返回值应为不超过 256 KiB 的 JSON 数据。超时会终止脚本进程，已产生的文件及外部操作不会回滚。

```js
// @uuid native-example
// @name 原生 Playwright 示例
// @author Veil
// @version 1.0.0
const page = await launch({ closeAfter: true });
await page.setContent("<button>提交</button>");
const text = await page.getByRole("button").evaluate(el => el.textContent);
const image = await page.screenshot();
return { text, pngBytes: image.length };
```

### 抓包示例

`page.waitForResponse` 使用 Playwright 原生匹配规则并返回 Response。若需要按 URL 子串过滤并获取序列化数据，可使用 `page.waitForCapturedResponse("/api/", { method: "GET" })`。抓包内容可能包含敏感信息，请只返回任务需要的字段。

```js
// @uuid capture-api-demo
// @name 页面抓取与接口抓包
// @author Veil
// @version 1.0.0
// @description 演示 DOM 操作、页面导航与 HTTP 接口抓包
// @timeout 20000
// @inputs {"keyword":{"type":"string","title":"URL 关键词","default":"/api/"}}
const page = await launch({ headless: true });
await page.startCapture({ url: params.keyword, resourceTypes: ["xhr", "fetch"] });
await page.goto("https://example.com/");
const title = await page.title();
const packets = await page.stopCapture();
log("窗口:", profile.name, "捕获请求数:", packets.length);
return {
  title,
  captured: packets.map((p) => ({
    url: p.url,
    method: p.method,
    status: p.status,
    json: p.json ?? null,
  })),
};
```


## 远程控制协议 1.3

Veil 主动连接配置的 WebSocket 服务。生产环境使用 `wss://`，本机回环地址可用 `ws://`。地址需包含非空授权查询参数。服务端负责验证授权。运行 `bun run remote` 可以打开本地控制台，将生成的地址填入 Veil 的远程控制设置。

### 设备识别

连接建立后，Veil 主动发送的第一条 JSON 消息为 `device.info`。自动重连和在线保存新名称时会再次发送。此事件没有 `requestId`，无需回复。

```json
{"event":"device.info","deviceId":"6871c660-4727-8c20-b405-b57faf89d755","deviceName":"工作机-macOS-Mac16,1"}
```

上游应先验证连接凭据，再按租户和 `deviceId` 更新或创建设备记录。将最新连接绑定到该记录，旧连接关闭时仅在它仍是当前连接的情况下标记离线。名称可重复、可修改，设备 ID 仅用于识别，不能代替身份验证。

- 设备名称默认为“电脑名称-系统-型号”。无法读取型号时显示处理器架构。在“设置 → 远程控制”可修改名称，清空并保存可恢复默认值。
- Veil 在本地用 macOS 平台 UUID 或 Windows SMBIOS UUID 生成专用 ID。原始 UUID 不发送给上游。系统标识不变时，重装 Veil 后仍能生成相同的 ID。不同服务器会收到同一个 ID，请仅连接受信任的服务器。
- 系统标识暂不可用时使用本地缓存。首次无法获取时会生成本地 UUID 并在设置中提示。清除数据或恢复系统标识后，本地生成的 ID 可能变化。更换主板、克隆虚拟机或厂商重复写入 UUID 也可能影响识别结果。

### 请求与响应

每条请求是一个 JSON 对象，包含 `op` 和唯一的非空字符串 `requestId`（最长 128 个字符）。单条请求最大 64 KiB。先调用 `hello` 获取协议版本和支持的操作。

| 操作 | 参数 | 返回内容 |
|---|---|---|
| `hello` | — | `protocolVersion`、`capabilities` |
| `template.list` | `device?` | 内置模板数组，每项包含 `id`、`device`、`name` |
| `tag.list` | — | 窗口标签 |
| `profile.list` / `profile.get` | `tag?` / `profileId` | 窗口摘要、状态、排队数 |
| `profile.create` | `templateId`、`name?`、`tag?` | 使用内置模板新建窗口，返回窗口摘要 |
| `profile.update` | `profileId`、`name?`、`tag?` | 至少提供一个修改项，返回更新后的摘要 |
| `profile.remove` | `profileId` | 删除窗口及其本地会话，返回 `{id, removed: true}` |
| `profile.open` / `profile.close` | `profileId` | 等待打开或关闭后返回结果 |
| `script.list` | — | 脚本 ID、元数据、哈希和授权状态 |
| `script.schema` | `scriptId` | 脚本参数定义、默认值和 JSON Schema |
| `script.run` | `profileId`、`scriptId`、`hash`、`params?`、`headless?`、`closeAfter?` | 等待脚本执行后返回报告 |
| `task.submit` | `taskOp` 和对应操作的参数 | 支持 `profile.open`、`profile.close`、`script.run`，先返回任务，再推送进度 |
| `task.get` | `taskId`、`waitMs?` | 查询当前任务，含已有结果、日志或错误 |
| `task.list` | `profileId?` | 当前控制端按窗口过滤后最近 40 条任务摘要 |
| `task.cancel` | `taskId` | 取消排队任务并立即释放名额，重复取消已取消的任务也会返回其状态 |

### 用模板管理窗口

调用 `template.list` 查询模板，响应的 `result` 直接返回数组。省略 `device` 获取全部模板，指定时可选 `Windows`、`MacBook`、`iPhone`、`Android`、`Tablet`。设备类型区分大小写，非法值返回 `invalid_request`。

```jsonc
{"requestId":"t1","op":"template.list"}
{"requestId":"t2","op":"template.list","device":"iPhone"}
```

选取返回项的 `id` 作为 `profile.create` 的 `templateId`。创建只需提供模板 ID，省略名称时使用模板显示名，省略标签时使用空字符串。Veil 自动生成独立种子并使用本机默认内核。创建不会打开窗口，启动前需要安装内核。

```jsonc
{"requestId":"c1","op":"profile.create","templateId":"ip13"}

// profileId 取创建结果中的 result.id
{"requestId":"c2","op":"profile.update","profileId":"<id>","name":"移动端测试","tag":"QA"}

// 删除会永久清除配置与本地登录数据
{"requestId":"c3","op":"profile.remove","profileId":"<id>"}
```

名称和标签各最多 64 个字符，名称不能留空。更新时省略的字段保持不变，传 `"tag":""` 可清空标签。三个操作都直接调用，拒绝表格之外的额外配置字段。未知模板返回 `template_not_found`，无效参数返回 `invalid_request`。更新和删除只适用于已关闭且无排队任务的窗口，否则返回 `profile_busy`。

### 提交和等待

```jsonc
// 使用 script.list 返回的 id 和 hash，参数按 script.schema 填写
{"requestId":"r1","op":"task.submit","taskOp":"script.run","profileId":"<id>","scriptId":"native-example","hash":"<sha256>","headless":true,"queueTimeoutMs":10000}

// 回执和事件仅展示关键字段
{"requestId":"r1","ok":true,"result":{"taskId":"t1","status":"queued"}}
{"event":"task.updated","task":{"requestId":"r1","taskId":"t1","status":"running"}}

// 可选，在断线重连或错过事件时主动查询
{"requestId":"r2","op":"task.get","taskId":"t1","waitMs":15000}
```

- **执行顺序**。同一窗口串行执行，运行中和排队中的任务合计最多 32 个，最多 128 个窗口同时处理队列。打开、关闭、执行脚本均可设置 `queueTimeoutMs`（1–600000 毫秒，默认 120000）。脚本的 `@timeout` 从开始执行脚本时计算。
- **查询与等待**。`waitMs` 取值 0–30000，默认 0。任务已结束时立即返回。等待超时返回当前状态，不会中止任务。若仍为 `queued` 或 `running`，用新的 `requestId` 继续查询。终态包括 `succeeded`、`warning`、`failed`、`cancelled`。
- **重试**。相同请求重发时复用原 `requestId`，对象字段顺序无关。缓存内重发 `task.submit` 会返回同一任务的最新状态。不同内容共用 ID 返回 `request_conflict`。新一轮查询和主动重新执行都应使用新 ID。
- **保留范围**。自动重连到同一地址时保留任务归属和最多 256 条请求缓存，切换地址或授权参数会隔离旧任务。任务记录仅保存在内存中，超过 100 条时优先清理已结束任务。缓存淘汰或应用重启后不保证幂等，请勿盲目重发有副作用的操作。
- **窗口冲突**。可见窗口已打开时，`headless: true` 请求直接返回 `script_headless_active`。若脚本内部才指定无头运行，已提交任务会转为失败。可先关闭窗口，或在脚本和请求中均使用可见模式。

请求错误在 `error` 中返回，异步执行错误在 `task.error` 中返回，均含 `code`、`message` 和 `retryable`。常见错误包括 `invalid_request`、`unsupported_op`、`script_approval_required`、`script_hash_mismatch`、`script_fields`、`queue_full`、`queue_timeout`、`script_timeout`、`task_not_found` 和 `task_not_cancellable`。
