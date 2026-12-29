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


## 远程控制协议 1.4

Veil 作为 WebSocket 客户端主动连接配置的远程控制端服务（支持 `ws://` 与 `wss://`，生产环境建议使用 `wss://`）。

- **连接地址约束**：URL 必须为 `ws://` 或 `wss://`，不得包含内联用户名、密码或 `#hash`，且必须至少携带一个键值均非空白的查询参数（如 `wss://example.com/ws?key=xxx`）供服务端鉴权。设置页会明文显示完整地址和授权参数，分享截图前请遮挡这些信息。运行 `bun run remote` 可启动本地远程控制测试台。
- **握手与心跳**：连接握手超时为 `10000 ms`。服务端可在连接建立后可选下发 `{"op":"welcome","ok":true}`（客户端忽略）或 `{"op":"welcome","ok":false}`（客户端立即断开并标记为 `unauthorized`）。连接就绪后，客户端每 `5000 ms` 发送一次带随机 UUID 负载的 WebSocket `Ping` 帧，若 `10000 ms` 内未收到匹配的 `Pong` 帧则断开；开启“自动连接”时按指数退避（`1s` 起，最大 `30s`）自动重连。
- **报文格式与限制**：所有消息均为 UTF-8 JSON 对象。服务端下发的单帧请求不得超过 **64 KiB**（`65536` 字节），每条请求必须包含非空字符串 `op` 与唯一非空字符串 `requestId`（去首尾空白后 `1`–`128` 字符）。

### 消息信封结构

```jsonc
// 1. 服务端 → Veil：请求信封
{
  "requestId": "req-001",
  "op": "hello"
  // ...各操作对应的输入参数
}

// 2. Veil → 服务端：成功响应信封
{
  "requestId": "req-001",
  "ok": true,
  "result": {}
}

// 3. Veil → 服务端：失败响应信封（报文非对象或 requestId 非法时 requestId 为 null）
{
  "requestId": "req-001",
  "ok": false,
  "error": {
    "code": "invalid_request",
    "message": "invalid_request",
    "retryable": false
  }
}

// 4. Veil → 服务端：主动推送事件信封（无 requestId，服务端无需回复）
{
  "event": "device.info",
  "deviceId": "6871c660-4727-8c20-b405-b57faf89d755",
  "deviceName": "工作机-macOS-Mac16,1"
}
```

---

### 公共数据结构

#### 1. `ProfileSummary`（窗口摘要）

出于安全隔离，远程接口返回的窗口摘要**不包含**备注（`note`）、启动网址（`entry`）、代理（`proxy`）、指纹种子（`seed`）及详细指纹参数。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `string` | 窗口唯一标识（UUID） |
| `name` | `string` | 窗口名称（1–64 字符） |
| `tag` | `string` | 窗口标签（0–64 字符，无标签时为 `""`） |
| `device` | `"Windows" \| "MacBook" \| "iPhone" \| "Android" \| "Tablet"` | 设备类型 |
| `modelId` | `string` | 内置设备模板 ID（如 `"ip13"`）；本机创建的自定义桌面配置为 `""` |
| `state` | `"closed" \| "queued" \| "warming" \| "open" \| "executing" \| "closing"` | 窗口实时状态：`closed` 已关闭、`queued` 排队待启动、`warming` 启动中、`open` 已打开空闲、`executing` 脚本或自检执行中、`closing` 关闭中 |
| `lastUsedAt` | `string \| null` | 最近一次打开或执行任务的 ISO-8601 时间戳；从未使用过为 `null` |
| `queued` | `number` | 该窗口队列中排队等待的任务数量（不含当前正在执行的任务） |
| `open` | `boolean` | 该窗口当前是否处于打开活动状态 |

#### 2. `TaskView`（任务详情与事件快照）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `taskId` | `string` | 任务唯一标识（UUID） |
| `requestId` | `string?` | 提交该任务时的远程请求 `requestId` |
| `profileId` | `string` | 目标窗口 ID |
| `profileName` | `string` | 提交任务时的目标窗口名称 |
| `op` | `"profile.open" \| "profile.close" \| "script.run"` | 任务对应的操作类型 |
| `source` | `"remote"` | 任务来源（远程控制端提交固定为 `"remote"`） |
| `scriptId` | `string?` | `op` 为 `"script.run"` 时的脚本 ID |
| `scriptName` | `string?` | `op` 为 `"script.run"` 时的脚本显示名称 |
| `status` | `"queued" \| "running" \| "succeeded" \| "warning" \| "failed" \| "cancelled"` | 任务状态。终态为 `succeeded`、`warning`、`failed`、`cancelled` |
| `createdAt` | `string` | 任务入队 ISO-8601 时间戳 |
| `startedAt` | `string?` | 任务开始执行 ISO-8601 时间戳 |
| `finishedAt` | `string?` | 任务结束/取消/超时 ISO-8601 时间戳 |
| `durationMs` | `number?` | 实际执行耗时（毫秒，不含排队等待时间） |
| `logs` | `ScriptLog[]?` | 脚本日志数组（`task.list` 摘要中省略），每项为 `{ level: "info" \| "warn", elapsedMs: number, message: string }`，最多 100 条、单条最长 500 字符 |
| `result` | `unknown?` | 任务执行结果（`task.list` 摘要中省略）：`profile.open` 为 `{ id, open: true }`，`profile.close` 为 `{ id, open: false }`，`script.run` 为 `{ script: ScriptRunReport }` |
| `error` | `ProtocolError?` | 失败时的结构化错误 `{ code: string, message: string, retryable: boolean }` |

#### 3. `ScriptRunReport`（脚本执行报告）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `source` | `string` | 脚本名称（`meta.name`） |
| `hash` | `string` | 本次执行脚本源码的 SHA-256 十六进制摘要 |
| `meta` | `ScriptMeta` | `{ uuid, name, version, author, timeoutMs, description }` |
| `status` | `"success" \| "warning" \| "failed"` | 脚本返回对象含 `status: false \| "failed" \| "error"` 时为 `"failed"`；含 `status: "warning"` 或调用过 `warn()` 时为 `"warning"`；其余为 `"success"` |
| `result` | `unknown` | 脚本 `return` 的 JSON 值（序列化体积上限 256 KiB） |
| `logs` | `ScriptLog[]` | 脚本内通过 `log(...)` / `warn(...)` 输出的日志列表 |
| `durationMs` | `number` | 脚本执行耗时（毫秒） |
| `executedAt` | `string` | 执行完毕的 ISO-8601 时间戳 |

---

### 客户端主动推送事件（Veil → 服务端）

推送事件不含 `requestId`，服务端无需回复。

#### 1. `device.info`

- **作用**：连接建立后由 Veil 发送的第一条消息，用于上报本机唯一识别码与设备名称；自动重连成功及用户在本地在线修改设备名称时会再次发送。上游应先校验连接凭据，再按租户 + `deviceId` 绑定最新连接（`deviceId` 仅用于设备识别，不能替代鉴权；原始系统硬件 UUID 不会离开本机）。
- **推送负载字段**：
  | 字段 | 类型 | 说明 |
  | --- | --- | --- |
  | `event` | `"device.info"` | 固定事件名 |
  | `deviceId` | `string` | 本机派生 UUIDv8（基于 macOS `IOPlatformUUID` / Windows SMBIOS UUID / Linux `machine-id` 域隔离哈希）或本地缓存 UUIDv4 |
  | `deviceName` | `string` | 设备名称（最长 128 字符，默认 `<电脑名称>-<系统>-<型号或架构>`，可在设置页自定义） |

#### 2. `task.updated`

- **作用**：当前控制端提交的任务在状态变化时（如 `queued` → `running` → `succeeded` / `warning` / `failed` / `cancelled`）实时推送最新快照。对于 `task.submit` 创建的任务，Veil 保证先发送 `task.submit` 的响应帧，再按序推送其后续 `task.updated` 事件。
- **推送负载字段**：
  | 字段 | 类型 | 说明 |
  | --- | --- | --- |
  | `event` | `"task.updated"` | 固定事件名 |
  | `task` | `TaskView` | 当前任务的完整快照（含已生成的 `logs`、`result` 或 `error`） |

---

### 服务端可选控制消息（服务端 → Veil）

#### `welcome`

- **作用**：连接建立初期由服务端下发鉴权结果通知（可选，无 `requestId`、无客户端响应）。
- **输入参数**：
  | 参数 | 类型 | 必填 | 说明 |
  | --- | --- | --- | --- |
  | `op` | `"welcome"` | 是 | 固定操作名 |
  | `ok` | `boolean` | 否 | 传 `false` 时客户端立即断开连接并记录错误 `unauthorized`；传 `true` 或省略时客户端忽略 |

---

### 请求操作详解（服务端 → Veil）

以下所有请求均须携带顶层字段 `requestId`（`string`，1–128 字符）与 `op`（`string`）。下文“返回参数”均指成功响应信封中 `result` 字段的内容。

#### 1. `hello`

- **作用**：协商协议版本号并获取当前客户端支持的全部远程操作列表，建议在收到 `device.info` 后首先调用。
- **输入参数**：无额外业务参数。
- **返回参数（`result`）**：
  | 字段 | 类型 | 说明 |
  | --- | --- | --- |
  | `protocolVersion` | `string` | 当前协议版本号，固定为 `"1.4"` |
  | `capabilities` | `string[]` | 客户端支持的操作名列表（共 18 项） |
- **示例**：
  ```jsonc
  // 请求
  {"requestId":"h1","op":"hello"}
  // 响应
  {"requestId":"h1","ok":true,"result":{"protocolVersion":"1.4","capabilities":["hello","template.list","tag.list","profile.list","profile.get","profile.create","profile.update","profile.remove","profile.open","profile.close","profile.pages","script.list","script.schema","script.run","task.submit","task.get","task.list","task.cancel"]}}
  ```

---

#### 2. `template.list`

- **作用**：查询内置设备指纹模板列表，用于获取创建新窗口所需的 `templateId`。
- **输入参数**：
  | 参数 | 类型 | 必填 | 说明 |
  | --- | --- | --- | --- |
  | `device` | `"Windows" \| "MacBook" \| "iPhone" \| "Android" \| "Tablet"` | 否 | 按设备类型过滤（区分大小写）；省略时返回全部设备类型的内置模板，非法值返回 `invalid_request` |
- **返回参数（`result`）**：模板对象数组 `Array<{ id: string, device: Device, name: string }>`
  | 字段 | 类型 | 说明 |
  | --- | --- | --- |
  | `[].id` | `string` | 模板唯一 ID（如 `"xps9310"`、`"air-m4"`、`"ip13"`、`"pixel9"`、`"ipad-air11"`），作为 `profile.create` 的 `templateId` |
  | `[].device` | `string` | 所属设备类型（`Windows` / `MacBook` / `iPhone` / `Android` / `Tablet`） |
  | `[].name` | `string` | 品牌与型号显示名（如 `"iPhone 13"`） |
- **示例**：
  ```jsonc
  {"requestId":"t1","op":"template.list","device":"iPhone"}
  ```

---

#### 3. `tag.list`

- **作用**：获取本地所有窗口当前在用的非空标签集合（去重并按字典序排序）。
- **输入参数**：无额外业务参数。
- **返回参数（`result`）**：`string[]`（标签名称数组，如 `["QA", "运营"]`）。

---

#### 4. `profile.list`

- **作用**：获取本地窗口列表及各窗口的实时运行状态与排队数。
- **输入参数**：
  | 参数 | 类型 | 必填 | 说明 |
  | --- | --- | --- | --- |
  | `tag` | `string` | 否 | 按标签精确筛选（最长 64 字符；传 `""` 筛选未设置标签的窗口，省略时返回全部窗口） |
- **返回参数（`result`）**：`ProfileSummary[]`（窗口摘要数组）。

---

#### 5. `profile.get`

- **作用**：查询指定单个窗口的摘要信息与实时状态。
- **输入参数**：
  | 参数 | 类型 | 必填 | 说明 |
  | --- | --- | --- | --- |
  | `profileId` | `string` | 是 | 目标窗口 UUID；不存在时返回 `profile_not_found` |
- **返回参数（`result`）**：`ProfileSummary` 对象。

---

#### 6. `profile.create`

- **作用**：按内置设备模板新建隔离浏览器窗口（自动填充设备屏幕、硬件、默认语言/时区与跟随内核的 UA，不会自动打开浏览器窗口；严格校验字段白名单，传入未列出的字段返回 `invalid_request`）。
- **输入参数**：
  | 参数 | 类型 | 必填 | 说明 |
  | --- | --- | --- | --- |
  | `templateId` | `string` | 是 | `template.list` 返回的模板 `id`；未知模板返回 `template_not_found` |
  | `name` | `string` | 否 | 窗口名称，去首尾空白后 1–64 字符；省略时默认取模板显示名称 |
  | `tag` | `string` | 否 | 窗口标签，去首尾空白后 0–64 字符；省略时默认 `""` |
  | `note` | `string` | 否 | 备注，去首尾空白后最多 160 字符；省略时默认 `""` |
  | `entry` | `string` | 否 | 启动网址字符串，多行用 `\n` 分隔，仅支持无内联账号密码的 `http://` 或 `https://` 地址；留空或省略时打开 `about:blank` |
  | `proxy` | `string` | 否 | 代理地址，支持 `http://`、`https://`、`socks5://`，须包含主机与端口且不含账号密码（如 `"socks5://127.0.0.1:1080"`）；留空或省略为直连 |
  | `blockImages` | `boolean` | 否 | 是否禁止加载图片并阻止注册 Service Worker，默认 `false` |
  | `engine` | `string` | 否 | 本机可用内核列表中的内核 ID；省略时使用本机首选内核（本机无可用内核定义时返回 `engine_missing`） |
  | `seed` | `number` | 否 | 指纹随机种子，范围 `10000`–`99999` 的整数且不可与已有窗口重复；省略时自动分配未占用种子 |
- **返回参数（`result`）**：新建窗口的 `ProfileSummary` 对象。
- **示例**：
  ```jsonc
  {"requestId":"c1","op":"profile.create","templateId":"ip13","name":"移动端测试","tag":"QA","note":"回归测试","entry":"https://example.com/\nhttps://example.org/","proxy":"socks5://localhost:1080","blockImages":true}
  ```

---

#### 7. `profile.update`

- **作用**：修改指定窗口的名称或标签。仅允许在窗口处于 `closed` 状态（未打开且无排队/执行中任务）时调用，否则返回 `profile_busy`；严格校验字段白名单。
- **输入参数**：
  | 参数 | 类型 | 必填 | 说明 |
  | --- | --- | --- | --- |
  | `profileId` | `string` | 是 | 目标窗口 ID；不存在时返回 `profile_not_found` |
  | `name` | `string` | 否 | 新窗口名称（去首尾空白后 1–64 字符）；`name` 与 `tag` 至少提供一项，省略项保持原值 |
  | `tag` | `string` | 否 | 新窗口标签（去首尾空白后 0–64 字符）；传 `""` 可清空标签 |
- **返回参数（`result`）**：更新后的 `ProfileSummary` 对象。

---

#### 8. `profile.remove`

- **作用**：永久删除指定窗口配置及其本地持久化会话目录（Cookies、LocalStorage 等登录态数据将被彻底清除）。仅允许在窗口处于 `closed` 状态时调用，否则返回 `profile_busy`；严格校验字段白名单。
- **输入参数**：
  | 参数 | 类型 | 必填 | 说明 |
  | --- | --- | --- | --- |
  | `profileId` | `string` | 是 | 目标窗口 ID；不存在时返回 `profile_not_found` |
- **返回参数（`result`）**：
  | 字段 | 类型 | 说明 |
  | --- | --- | --- |
  | `id` | `string` | 已删除的窗口 ID |
  | `removed` | `true` | 固定为 `true` |

---

#### 9. `profile.open`

- **作用**：将“打开窗口”任务排入目标窗口队列，等待浏览器启动并加载启动网址完成后同步返回结果（执行前须已在本机安装该窗口所选内核）。
- **输入参数**：
  | 参数 | 类型 | 必填 | 说明 |
  | --- | --- | --- | --- |
  | `profileId` | `string` | 是 | 目标窗口 ID |
  | `queueTimeoutMs` | `number` | 否 | 排队等待超时毫秒数（整数 `1`–`600000`，默认 `120000`） |
- **返回参数（`result`）**：
  | 字段 | 类型 | 说明 |
  | --- | --- | --- |
  | `id` | `string` | 窗口 ID |
  | `open` | `true` | 固定为 `true` |

---

#### 10. `profile.close`

- **作用**：将“关闭窗口”任务排入目标窗口队列，等待浏览器窗口关闭完成后同步返回结果。
- **输入参数**：
  | 参数 | 类型 | 必填 | 说明 |
  | --- | --- | --- | --- |
  | `profileId` | `string` | 是 | 目标窗口 ID |
  | `queueTimeoutMs` | `number` | 否 | 排队等待超时毫秒数（整数 `1`–`600000`，默认 `120000`） |
- **返回参数（`result`）**：
  | 字段 | 类型 | 说明 |
  | --- | --- | --- |
  | `id` | `string` | 窗口 ID |
  | `open` | `false` | 固定为 `false` |

---

#### 11. `profile.pages`

- **作用**：实时读取指定窗口当前所有已打开标签页的 URL、标题及对应的页面 Base64 截屏。该操作直接读取活动浏览器会话，不进入窗口串行任务队列，因此即使窗口正在运行自动化脚本也可实时观测当前页面状态与画面。严格校验字段白名单，传入未列出字段返回 `invalid_request`。
- **输入参数**：
  | 参数 | 类型 | 必填 | 说明 |
  | --- | --- | --- | --- |
  | `profileId` | `string` | 是 | 目标窗口 ID；不存在时返回 `profile_not_found` |
  | `pageIndex` | `number` | 否 | 标签页索引（从 `0` 开始的非负整数）。省略时一次性返回该窗口所有已打开标签页及其截屏数组；传入时仅截取并返回对应单个标签页（窗口未打开或索引越界时返回 `page_not_found`） |
  | `screenshot` | `boolean` | 否 | 是否同时截取页面图片，默认 `true`；传 `false` 时仅轻量返回各标签页的 `index`、`url`、`title` |
  | `type` | `"jpeg" \| "png"` | 否 | 截屏图片编码格式，默认 `"jpeg"` |
  | `quality` | `number` | 否 | JPEG 压缩质量（整数 `1`–`100`，默认 `80`；仅在 `type` 为 `"jpeg"` 或省略时有效，`type: "png"` 时传入会返回 `invalid_request`） |
  | `fullPage` | `boolean` | 否 | 是否截取完整可滚动长页面，默认 `false`（仅截取当前视口） |
- **返回参数（`result`）**：
  | 字段 | 类型 | 说明 |
  | --- | --- | --- |
  | `id` | `string` | 窗口 ID |
  | `open` | `boolean` | 窗口当前是否处于打开状态（未打开且未传 `pageIndex` 时返回 `open: false, totalPages: 0, pages: []`） |
  | `totalPages` | `number` | 该窗口当前打开的活动标签页总数 |
  | `pages` | `CapturedPage[]` | 标签页数组（未传 `pageIndex` 时含全部标签页，传入 `pageIndex` 时仅含该标签页） |
  | `pages[].index` | `number` | 标签页在窗口中的索引（从 `0` 开始） |
  | `pages[].url` | `string` | 标签页当前 URL |
  | `pages[].title` | `string` | 标签页文档标题（加载中无法读取时为 `""`） |
  | `pages[].mimeType` | `"image/jpeg" \| "image/png"` | 图片 MIME 类型（`screenshot: false` 时省略） |
  | `pages[].screenshot` | `string` | 图片内容的原始 Base64 编码字符串，不含 `data:` 前缀（`screenshot: false` 时省略） |
- **示例**：
  ```jsonc
  // 1. 获取窗口所有已打开标签页的 URL 与截屏
  {"requestId":"p1","op":"profile.pages","profileId":"<id>"}

  // 2. 仅截取第 2 个标签页（index = 1），使用 PNG 原图
  {"requestId":"p2","op":"profile.pages","profileId":"<id>","pageIndex":1,"type":"png"}

  // 3. 仅快速查询所有已打开标签页 URL 与标题，不截屏
  {"requestId":"p3","op":"profile.pages","profileId":"<id>","screenshot":false}
  ```

---

#### 12. `script.list`

- **作用**：查询本机已导入保存的所有自动化脚本清单、源码哈希及本机审核授权状态。
- **输入参数**：无额外业务参数。
- **返回参数（`result`）**：脚本摘要数组 `ScriptSummary[]`
  | 字段 | 类型 | 说明 |
  | --- | --- | --- |
  | `[].id` | `string` | 脚本唯一标识（`@uuid`） |
  | `[].meta` | `ScriptMeta` | `{ uuid, name, version, author, timeoutMs, description }` |
  | `[].hash` | `string` | 脚本源码 SHA-256 十六进制摘要（调用 `script.run` 时须传入该值进行一致性校验） |
  | `[].approved` | `boolean` | 是否已在本机界面完成代码审核并授权执行 |

---

#### 13. `script.schema`

- **作用**：获取指定脚本的参数字段约束、默认值及标准 JSON Schema，用于远程端动态渲染表单或预校验入参。
- **输入参数**：
  | 参数 | 类型 | 必填 | 说明 |
  | --- | --- | --- | --- |
  | `scriptId` | `string` | 是 | 脚本 `id`；不存在时返回 `script_not_found` |
- **返回参数（`result`）**：
  | 字段 | 类型 | 说明 |
  | --- | --- | --- |
  | `id` | `string` | 脚本唯一标识 |
  | `approved` | `boolean` | 是否已在本机审核授权 |
  | `hash` | `string` | 脚本源码 SHA-256 |
  | `meta` | `ScriptMeta` | 脚本元数据 |
  | `fields` | `Record<string, Field>` | 参数字段定义字典，每项含 `title`、`type`（`"string" \| "number" \| "integer" \| "boolean"`）及可选的 `default`、`required`、`enum`、`format`（`"date" \| "url" \| "email" \| "textarea"`）、`description`、`placeholder`、`min`、`max`、`maxLength`、`pattern` |
  | `schema` | `object` | 标准 JSON Schema（`type: "object"`, `additionalProperties: false`, `properties`, `required`） |

---

#### 14. `script.run`

- **作用**：在目标窗口上排队并运行已授权的 Playwright 脚本，同步阻塞等待脚本执行结束后直接返回运行报告（耗时较长或高并发排队场景请优先使用 `task.submit`）。
- **输入参数**：
  | 参数 | 类型 | 必填 | 说明 |
  | --- | --- | --- | --- |
  | `profileId` | `string` | 是 | 目标窗口 ID；不存在时返回 `profile_not_found` |
  | `scriptId` | `string` | 是 | 脚本 ID；不存在时返回 `script_not_found`，未在本机审核授权返回 `script_approval_required` |
  | `hash` | `string` | 是 | 期望执行的脚本源码 SHA-256；与本机当前版本不一致时返回 `script_hash_mismatch` |
  | `params` | `Record<string, unknown>` | 否 | 脚本业务参数对象，键名必须在 `script.schema` 的 `fields` 中定义且通过类型、枚举、数值范围与正则校验，否则返回 `script_fields`；省略时使用脚本定义的默认值 |
  | `headless` | `boolean` | 否 | 是否以无头模式启动浏览器，默认 `false`；若目标窗口当前已以可见模式打开，传 `true` 会直接拒绝并返回 `script_headless_active` |
  | `closeAfter` | `boolean` | 否 | 脚本内 `launch()` 未显式指定 `closeAfter` 时，是否在脚本结束后自动关闭本次租赁的标签页或无头会话，默认 `false` |
  | `queueTimeoutMs` | `number` | 否 | 排队等待超时毫秒数（整数 `1`–`600000`，默认 `120000`；脚本自身的 `@timeout` 从真正开始执行时起算） |
- **返回参数（`result`）**：
  | 字段 | 类型 | 说明 |
  | --- | --- | --- |
  | `script` | `ScriptRunReport` | 脚本执行报告（含 `status`、`result`、`logs`、`durationMs`、`executedAt` 等，详见公共数据结构） |

---

#### 15. `task.submit`

- **作用**：异步将窗口开关或脚本运行任务提交到目标窗口队列，入队后立即返回任务初始记录（不阻塞等待执行完成），后续执行进度与最终结果通过 `task.updated` 事件推送，也可通过 `task.get` 主动拉取。
- **输入参数**：
  | 参数 | 类型 | 必填 | 说明 |
  | --- | --- | --- | --- |
  | `taskOp` | `"profile.open" \| "profile.close" \| "script.run"` | 是 | 要异步提交的目标操作类型；其他值返回 `unsupported_op` |
  | `profileId` | `string` | 是 | 目标窗口 ID |
  | `queueTimeoutMs` | `number` | 否 | 排队等待超时毫秒数（整数 `1`–`600000`，默认 `120000`） |
  | `scriptId` | `string` | 条件必填 | `taskOp === "script.run"` 时必填，校验规则同 `script.run` |
  | `hash` | `string` | 条件必填 | `taskOp === "script.run"` 时必填，校验规则同 `script.run` |
  | `params` | `Record<string, unknown>` | 否 | `taskOp === "script.run"` 时可选，校验规则同 `script.run` |
  | `headless` | `boolean` | 否 | `taskOp === "script.run"` 时可选，校验规则同 `script.run` |
  | `closeAfter` | `boolean` | 否 | `taskOp === "script.run"` 时可选，校验规则同 `script.run` |
- **返回参数（`result`）**：`TaskView` 对象（初始 `status` 通常为 `"queued"`）。
- **示例**：
  ```jsonc
  // 提交异步脚本任务
  {"requestId":"r1","op":"task.submit","taskOp":"script.run","profileId":"<id>","scriptId":"native-example","hash":"<sha256>","headless":true,"closeAfter":true,"queueTimeoutMs":10000}

  // 立即收到入队响应
  {"requestId":"r1","ok":true,"result":{"taskId":"t1","requestId":"r1","profileId":"<id>","profileName":"移动端测试","scriptId":"native-example","scriptName":"原生 Playwright 示例","op":"script.run","source":"remote","status":"queued","createdAt":"2026-12-29T12:00:00.000Z"}}

  // 状态推进时收到事件推送
  {"event":"task.updated","task":{"taskId":"t1","requestId":"r1","op":"script.run","status":"running","startedAt":"2026-12-29T12:00:00.015Z", "...":"..."}}
  ```

---

#### 16. `task.get`

- **作用**：按 `taskId` 查询当前控制端所提交任务的完整详情（含 `logs`、`result`、`error`），支持可选长轮询等待任务进入终态（用于断线重连后补查状态）。仅能访问当前连接归属的任务，否则返回 `task_not_found`。
- **输入参数**：
  | 参数 | 类型 | 必填 | 说明 |
  | --- | --- | --- | --- |
  | `taskId` | `string` | 是 | 目标任务 UUID |
  | `waitMs` | `number` | 否 | 长轮询最多等待毫秒数（整数 `0`–`30000`，默认 `0`）。任务已处于终态时立即返回；等待期满仍为 `queued` 或 `running` 时返回当前状态快照，**不会**中止任务 |
- **返回参数（`result`）**：完整的 `TaskView` 对象。

---

#### 17. `task.list`

- **作用**：查询当前控制端最近提交的任务摘要列表（按入队时间倒序，最多返回最近 `40` 条；列表项省略 `logs` 与 `result` 字段）。
- **输入参数**：
  | 参数 | 类型 | 必填 | 说明 |
  | --- | --- | --- | --- |
  | `profileId` | `string` | 否 | 按窗口 ID 筛选；省略或传 `""` 返回当前控制端在全部窗口下的最近任务 |
- **返回参数（`result`）**：`Omit<TaskView, "logs" | "result">[]`（任务摘要数组）。

---

#### 18. `task.cancel`

- **作用**：取消当前控制端提交且仍处于 `queued` 排队状态的任务并立即释放窗口队列名额。对已处于 `cancelled` 状态的任务重复调用会幂等返回该任务快照；若任务已开始执行（`running`）或已结束为其他终态，返回 `task_not_cancellable`。
- **输入参数**：
  | 参数 | 类型 | 必填 | 说明 |
  | --- | --- | --- | --- |
  | `taskId` | `string` | 是 | 目标任务 UUID；非当前控制端归属或不存在时返回 `task_not_found` |
- **返回参数（`result`）**：取消后的 `TaskView` 对象（`status: "cancelled"`，含 `finishedAt`）。

---

### 队列调度、幂等重试与状态保留规则

- **单窗口串行与全局容量限制**：同一窗口内的任务严格按 FIFO 串行执行，单个窗口排队与执行中的任务合计最多 **32** 个（`queuePerProfile: 32`），全局最多 **128** 个窗口同时存在活动队列（`maxProfiles: 128`），超出返回 `queue_full`。
- **请求幂等去重**：客户端为当前服务器地址维护最多 **256** 条 `requestId` 去重缓存（按请求 JSON 规范化摘要比对，与对象键顺序无关）。网络抖动重发完全相同的请求时复用原 `requestId`：缓存命中 `task.submit` 会返回同一任务的最新 `TaskView`；若相同 `requestId` 携带不同请求参数则返回 `request_conflict`；若 256 个请求全部仍在并发执行中未完成则返回 `busy`。主动发起新一轮查询（如再次 `task.get`）或重新执行任务必须使用新的 `requestId`。
- **归属隔离与内存回收**：自动重连到完全相同的远程地址（含查询参数）时保留任务归属与请求去重缓存；修改远程地址或授权参数会切换控制端会话并隔离旧任务。任务历史仅驻留内存（上限 **100** 条，超出时按 FIFO 淘汰已结束任务，活跃任务不受影响），应用重启后清空。
- **可见窗口与无头冲突**：若目标窗口已打开可见浏览器界面，请求传 `headless: true` 会在提交前直接拒绝并返回 `script_headless_active`；若请求未传 `headless: true` 但脚本代码内部调用了 `launch({ headless: true })`，已入队任务在执行阶段会转为 `failed`（`task.error.code` 为 `script_headless_active`）。

---

### 错误码速查表

同步校验失败在响应顶层 `error` 返回；异步任务执行失败在 `TaskView.error` 返回。两者结构均为 `{ code, message, retryable }`：

| `code` | `retryable` | 触发原因与处理建议 |
| --- | --- | --- |
| `invalid_request` | `false` | 请求 JSON 字段类型不符、缺少必填项、包含未授权额外字段，或 URL / 代理 / 种子 / 超时参数超出合法范围 |
| `request_conflict` | `false` | 复用了已存在的 `requestId`，但请求体内容与首次请求不一致 |
| `unsupported_op` | `false` | 未知的 `op` 或 `task.submit` 中传入了不支持的 `taskOp` |
| `busy` | `true` | 当前控制端并发未完成请求数已达 256 上限，稍后退避重试 |
| `queue_full` | `true` | 单窗口排队任务达 32 上限，或全局活动队列窗口数达 128 上限，等待队列释放后重试 |
| `queue_timeout` | `true` | 任务在窗口队列中等待时间超过 `queueTimeoutMs`，已自动出队标记失败 |
| `engine_busy` | `true` | 目标浏览器内核正在安装或热更新中，完成后可重试 |
| `engine_missing` | `false` | 本机未安装目标窗口所需的浏览器内核，需先在客户端下载安装 |
| `engine_incompatible` | `false` | 所选内核与窗口配置不兼容（如 Firefox 内核启用了移动布局） |
| `template_not_found` | `false` | `profile.create` 传入的 `templateId` 不在 `template.list` 中 |
| `profile_not_found` | `false` | 指定的 `profileId` 不存在或已被删除 |
| `profile_busy` | `false` | 窗口当前已打开或存在排队/运行中任务，无法执行 `profile.update` 或 `profile.remove` |
| `page_not_found` | `false` | `profile.pages` 传入了 `pageIndex`，但目标窗口尚未打开或标签页索引越界/已关闭 |
| `screenshot_failed` | `false` | 页面渲染异常或单页截屏超过 `10000 ms` 超时，未能完成截屏 |
| `script_not_found` / `script_missing` | `false` | 指定的 `scriptId` 未在本机注册或已被删除 |
| `script_approval_required` | `false` | 脚本尚未在本机「设置 → 自动脚本」中完成人工审核与保存授权 |
| `script_hash_mismatch` / `script_changed` | `false` | 请求携带的 `hash` 与本机当前脚本源码 SHA-256 不一致，需重新调用 `script.list` / `script.schema` 同步 |
| `script_fields` | `false` | `params` 含未声明字段，或字段类型、必填项、枚举值、数值区间、长度、正则校验未通过 |
| `script_headless_active` | `false` | 目标窗口已处于可见打开状态，无法以 `headless: true` 无头模式运行（需先 `profile.close` 或改用可见模式） |
| `script_timeout` | `false` | 脚本执行耗时超过文件头 `@timeout` 限制，子进程已被强制终止 |
| `script_result_size` | `false` | 脚本 `return` 返回值 JSON 序列化后超过 256 KiB 上限 |
| `script_failed` | `false` | 脚本返回值显式声明失败（`status: false \| "failed" \| "error"`） |
| `task_not_found` | `false` | `taskId` 不存在、已被内存淘汰，或不属于当前控制端连接会话 |
| `task_not_cancellable` | `false` | 任务已进入 `running` 执行态或已处于非 `cancelled` 终态，无法取消排队 |
| `client_shutting_down` | `false` | Veil 客户端正在退出或准备安装更新，不再接收新任务 |
| `execution_failed` | `false` | 其他运行时异常（如浏览器进程意外退出、网络启动页加载失败等） |
