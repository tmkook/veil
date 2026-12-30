# Veil

管理独立 Chromium 窗口、设备模板及自动化脚本的桌面客户端。当前迁移状态与已知限制见 [迁移进度](PROGRESS.md)。

## 安装

- Apple Silicon，macOS 13 或更高版本。解压 `Veil-macOS-arm64.zip`，将 Veil.app 拖到「应用程序」。界面使用系统 WKWebView。本地测试包仅有临时应用签名，未通过 Apple 公证。
- Windows x64。常规安装使用 `Veil-Windows-x64.exe`，内置 Microsoft Edge WebView2 Evergreen 引导程序。缺少运行时时直接打开微软交互引导，需要联网下载。已有运行时时，每次手动安装都会显示版本，可选择运行微软引导程序或继续安装 Veil。微软常青版自行更新，引导程序可能提示已安装。静默安装和后台更新跳过此询问。

Windows 安装程序要求 Windows 10 1809 x64 或更高版本，检查系统解压工具及系统年份。安装 WebView2 前，系统自带的 curl 向 `https://www.bing.com/` 发起一次 HTTPS HEAD 请求，不跟随重定向，连接超时 3 秒，请求超时 4 秒。失败时可按提示修复并重试，或在确认仅 Bing 不可用时忽略。系统按既有策略更新受信任的证书，安装器不批量导入证书、不关闭 TLS 校验。一次请求不能证明其他站点或代理证书可用。

Windows 安装结束前，安装器会运行 `Veil.exe --verify-install`。该模式隐藏主窗口，不启动托盘、远控或浏览器，验证实际用户数据、内核和临时目录的读写、配置解析、WebView 和主界面 IPC。验证失败时可以修复后重试。取消不会清空用户数据，也不会自动回滚已复制的文件。缺少浏览器内核不影响完成安装，建议首次选择 ZIP 内核。EXE 内核需要安装在默认路径的 64 位 7-Zip。正常启动不弹出环境检测。

macOS 仍使用拖放安装，没有安装向导。打包时用临时目录执行启动验证，不检查目标电脑的网络或用户目录。

### 下载与自动更新

「通用设置 → 下载加速」选择预设或清空时立即保存。自定义 HTTPS 地址在停止输入 600 毫秒、按回车或离开输入框时保存。无效地址不会替换上一次有效配置。

正式更新签名包默认开启「自动检查并安装更新」，可在「关于我们」关闭，已关闭的设置会保留。Veil 运行期间（含托盘）启动后首次检查，之后每 6 小时检查一次，失败后 30 分钟重试。下载并验签后，等待设置和其他对话框关闭、修改已保存、浏览器窗口及任务结束，且至少 30 秒无点击或按键，再安装并重启。关闭开关会取消尚未开始安装的自动更新。退出应用后不运行后台服务。


### 后台运行

点击关闭按钮后，Veil 隐藏主窗口，保留浏览器会话和远程连接。macOS 点击 Dock 中的 Veil 恢复主窗口，Windows 左键单击托盘图标恢复主窗口。两端不显示应用菜单栏。托盘菜单依次为「新建窗口」「关闭全部」「应用设置」「强制退出」。关闭全部只关闭浏览器窗口。强制退出会终止任务并退出应用，未保存的修改将丢失。若系统未能创建托盘图标，关闭按钮保留常规退出行为。

第一次使用时从内核管理下载浏览器内核。WebView 负责桌面界面，操作网页使用单独的 Chromium 内核。不同版本的应用应使用各自的数据目录。默认目录由 Tauri 按 `com.tmkook.veil` 确定，可设置 `VEIL_DATA_DIR` 指定测试目录。不会自动覆盖旧版数据。

## 开发与验证

需 Rust 1.93 或更新版本、macOS Xcode 命令行工具或 Windows C++ Build Tools、Windows SDK、WebView2。发布脚本在 Windows 使用 Git Bash。

```sh
cargo build --locked -p veil
cargo run --locked -p veil
cargo test --locked --workspace
cargo fmt --all --check
cargo clippy --locked --workspace --all-targets -- -D warnings
cargo install tauri-cli --version 2.13.1 --locked
bash tools/package.sh
```

首次构建需要联网。Rust 根据 `src-tauri/frontend.lock.json` 下载并校验原生 esbuild 与界面依赖，缓存位于系统缓存目录的 `veil-build/frontend`。临时解包目录在构建结束时释放。界面继续使用 Hono JSX、Lucide 和 Basecoat，Rust 直接运行原生编译器。构建及桌面运行均无需安装 Node.js、Bun、Python 或 JavaScript 包管理器。依赖缓存就绪后可执行 `CARGO_NET_OFFLINE=true cargo build --offline --locked -p veil`。Tauri 打包另需对应平台安装工具和 WebView2 分发文件。

真实浏览器测试需先完成调试构建。设置 `VEIL_ENGINE` 为 Chromium 可执行文件的绝对路径，然后运行以下命令。测试使用临时目录，会短暂打开浏览器窗口。

```sh
cargo test --workspace --locked -- --include-ignored --skip adapter_regression
```

额外的 adapter_regression 需要 `VEIL_ADAPTER_TEST` 指向自备的本地回放目录，目录内含 fixture.js。仓库不包含业务脚本、账号数据及凭据。

## 代码结构

| 目录 | 职责 |
| --- | --- |
| src/ui | 窗口、设置、脚本与诊断界面 |
| src/shared | IPC 数据结构、下载地址及可复用的纯函数入口 |
| src/core、src/devices、src/engines | 配置校验、模板和内核适配 |
| src-tauri/src | 应用生命周期、IPC、持久化、任务队列、内核管理和更新 |
| src-tauri/src/remote | WebSocket 连接、设备身份和协议分发 |
| crates/automation | Chromium 子进程、CDP 连接与 QuickJS 脚本执行 |
| tools | 打包、版本递增与 GitHub 发布 |

UI 通过 Tauri IPC 调用本机功能。配置校验和模板转换通过单独的 QuickJS 上下文复用。用户脚本在独立工作进程中执行，按窗口排队，支持超时和取消。脚本可操作所选窗口的已登录页面，仅导入可信脚本，并仅连接可信控制端。

```js
// @uuid demo-title
// @name 读取标题
// @author Veil
// @version 1.0.0
const page = await launch({closeAfter: true});
await page.goto("data:text/html,<title>Veil</title>");
return {title: await page.title()};
```

提供 launch、params、profile、log、warn、sleep 及常用页面、定位器、网络监听、截图等接口。只支持已实现的 Playwright 风格接口。旧脚本中的 Bun.sleep 应改用 sleep。完整 API 以 crates/automation/src 下的 bridge.js、locators.js 和 network.js 为准。

## 构建与发布

普通推送和 PR 触发测试打包。打包结果在 dist。正式发布前需配置仓库变量 `VEIL_TAURI_PUBLIC_KEY` 和 Actions 密钥 `TAURI_SIGNING_PRIVATE_KEY`、`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。公钥变量必须与仓库中的 `tools/updater.pub` 一致。请离线备份长期密钥和密码。Tauri 更新签名独立于 Windows Authenticode 和 Apple Developer ID。签名校验覆盖更新包和版本号。未配置公钥的开发包只提供版本查询和手动下载。

在干净且已关联 origin 的 main 分支上，`bash tools/release.sh --dry-run` 预览下一版本，`bash tools/release.sh` 递增版本、测试、提交、打标签并推送。补丁和次版本逢十进一。标签触发两个平台的打包与验签，通过后发布两个安装产物。更新清单和 macOS 更新归档另存 gh-pages 的 tauri 目录。默认仓库地址为 tmkook/veil，分叉项目需同步修改更新地址、仓库校验及公钥。

项目采用 [MIT 许可证](LICENSE)。安装包的 licenses/ThirdParty.txt 包含随附依赖声明。
