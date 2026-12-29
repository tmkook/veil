# 参与 Veil 开发

请用 `package.json` 中 `packageManager` 指定的 Bun 版本执行 `bun install --frozen-lockfile`。提交前运行 `bun run check`。本地安装 Google Chrome 后可用 `TEST_CHROME=1 bun run check` 运行浏览器集成测试。修改界面时请附上脱敏截图，修复问题时请附上能复现问题的测试。

报告问题时请提供 Veil 版本、操作系统、处理器架构、内核版本、复现步骤和预期行为。请勿上传个人配置、登录态、代理凭证或带授权参数的地址。

## 代码结构

Veil 在一个 Bun 进程内组装本地 HTTP 服务、远控连接和浏览器运行时。WebView 使用单独构建的前端，自动化脚本由独立 Worker 执行。

| 目录 | 职责 |
| --- | --- |
| `src/main.ts` | 读取启动配置，组装服务，处理退出 |
| `src/server/` | Hono 路由、来源与会话校验、静态资源、状态快照 |
| `src/remote/` | WebSocket 连接、协议与能力声明、指令分发 |
| `src/core/` | 环境持久化、会话、任务队列和运行时调度 |
| `src/engines/` | 内核目录、版本查询、下载、安装、管理与适配 |
| `src/devices/` | 设备型号、预设、字段校验和启动参数 |
| `src/automation/` | 脚本库、参数解析、Worker、进程通信和抓包 |
| `src/diagnostics/` | 环境自检、启动检查、连接检测和修复操作 |
| `src/shared/` | 前后端数据契约和通用地址处理 |
| `src/ui/` | 前端入口、界面组件、设置、Hooks 和样式 |
| `src/assets/` | 应用图标等静态资源 |

跨模块引用使用 `@/` 指向 `src/`，模块内部用相对路径。前端只在运行时导入浏览器可用的代码，引用服务端类型请使用 `import type`。HTTP 和 WebSocket 共享同一个 Runtime 和 Profiles。新增具体 POST 路由要放在 `/:id` 之前。变更远控操作时一并更新 `remote/protocol.ts`、`remote/dispatcher.ts`、协议文档和测试。

测试按模块放在 `test/` 下。可单独运行 `bun test test/remote` 或 `bun test test/integration/pack.test.ts`。后者在带空格的临时目录中验证预构建前端、HTTP 服务和独立 Worker。指定 `TEST_ENGINES` 和 `TEST_ENGINE_ROOT` 可对本机已安装的内核执行附加集成测试。

开发时服务从 `src/ui/main.tsx` 构建前端。打包时 `tools/pack.ts` 预编译生成 `src/ui.js`，并保留服务端 JSX、样式和路径别名配置。更改入口时请同步检查 `package.json`、`macos/main.swift`、`windows/Veil.cmd` 和 `tools/smoke.ts`。普通 CI 在 Windows 上构建并静默安装、验证和卸载测试包，发布流程见下文。

运行 `bun run clean` 可删除整个 `dist/`，包括其中的历史安装包。该命令保留 `.data/` 中的环境和缓存。

## 第三方许可证

`tools/pack.ts` 调用 `tools/licenses.ts`，从已安装的直接生产依赖中收集许可和声明文件，原样复制仓库中的 Bun 许可说明。macOS 构建还会传入已验证的 Sparkle 包中的 LICENSE 和版本号。缺失许可证、空文件或缺少 Playwright 声明会中止打包。

macOS 在 `Veil.app/Contents/Resources/studio/licenses/` 查看，Windows 在安装目录的 `licenses/` 查看。`INDEX.txt` 记录组件版本和文件名。项目本身的 MIT 许可证仍单独保存在 `LICENSE`。

添加依赖时请核对传递依赖、内嵌组件和非标准许可文件，按需更新收集脚本及 `test/integration/pack.test.ts`。升级 Bun 时检查运行时许可说明是否与版本匹配。

## 维护者发布流程

1. 在 `main` 上提交本次要发布的功能和文档，按需更新 `.github/RELEASE.md`。请确认新增文件已纳入 Git。发布命令不会提交未跟踪文件。
2. 在项目根目录执行以下命令。

```sh
bun run release
```

命令检查工作区、远端 main 和标签，自动递增版本，运行 `bun run check`，只提交 `package.json`，创建带注释的版本标签，再原子推送 main 和标签。无需手动改版本。版本末两位逢十进一，例如 `0.0.9 → 0.1.0`、`0.9.9 → 1.0.0`。

本地检查失败会恢复原版本。若版本提交已创建但推送失败，修复网络或权限后可直接重跑同一命令，保留该版本提交作为 HEAD。若标签已经推送，构建失败请在 GitHub Actions 重跑失败的任务，避免再次递增版本。

3. 在 Actions → Release 查看结果。标签和版本必须一致。检查通过后分别构建 macOS arm64 与 Windows x64，使用包内 Bun 检查首页、API、版本与静态资源，校验两份产物后创建 GitHub Release。只上传包含 Veil.app 的 ZIP 和 Veil-Setup.exe，SHA-256 写入发布说明。仅发布任务拥有仓库内容写权限。临时失败可重新运行任务，已公开的版本请用新版本修复。

仅调试时可用 `bun tools/version.ts` 单独递增版本，或用 `bash macos/release.sh` 在本机测试签名。两者都不会推送。正式发布前请避免额外递增版本。

## 自动升级与签名

发布工作流使用 GitHub 提供的 `GITHUB_TOKEN` 创建 Release，并在安装文件可下载后将 `appcast.xml` 和 `windows.json` 推送到 `gh-pages` 分支。允许该工作流写入此分支。客户端通过 raw.githubusercontent.com 读取签名元数据，无需启用 Pages。发布后检查两个文件中的版本和下载地址。缓存刷新期间若更新暂不可用，稍后重试。

仓库 Actions Secret `VEIL_UPDATE_KEY` 保存 Base64 编码的 32 字节 Ed25519 私钥种子。对应公钥在 `tools/update.pub`，随两端应用分发。请离线备份密钥，限制可创建发布标签和修改工作流的人员。已有客户端只信任内置公钥，直接换钥会中断升级。分叉发行前请替换密钥及代码、构建脚本中的仓库地址。更新签名独立于系统代码签名。

macOS 使用 Sparkle 验证更新源和 ZIP，Windows 验证版本、安装包长度、SHA-256 和签名后静默安装。Windows CI 使用临时密钥和本地安装包模拟旧版，验证升级、重启、数据保留和卸载。若发布后仅元数据推送失败，请在同一次运行中重试失败的发布任务，保留原构建产物以便校验已发布文件。

仅在构建机钥匙串已安装签名证书和私钥时设置 `MACOS_CODESIGN_IDENTITY`。

升级 Bun 时更新 `package.json` 的 `packageManager`，并核对 `licenses/Bun-LICENSE.md`。CI 和发布工作流从 `packageManager` 读取版本。

若 macOS 运行器长时间排队，可取消本次运行，在 Actions → Release → Run workflow 选择 main，填写已有标签并选择备用 macOS 运行器。手动任务会从该标签解析提交，所有平台都构建同一个提交，发布前再次确认标签未变。

## Playwright 升级检查

`src/automation/channel.ts` 使用锁定版本的 playwright-core 内部通信接口，将窗口的浏览器通过进程间通信交给脚本。升级依赖时运行 `TEST_CHROME=1 TEST_VISIBLE=1 bun run check`，重点检查真实 Page、回调、截图、连续任务、窗口复用和远程无头冲突。在打包产物上运行 `bun tools/smoke.ts <应用内 studio 目录或 Windows 便携目录>` 检查脚本进程是否能加载 Playwright。
