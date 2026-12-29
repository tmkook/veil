Veil 支持独立的浏览器配置、登录态和代理，可通过 Playwright 脚本执行测试，也可以连接受信任的 WebSocket 服务编排任务。

| 系统 | 下载与启动 |
| --- | --- |
| macOS · Apple Silicon | 下载文件名以 `-arm64.zip` 结尾的压缩包，解压后将 Veil.app 移入“应用程序”。 |
| Windows · x64 | 运行 `Veil-Setup.exe`，安装后从开始菜单启动。使用期间保持终端打开，关闭终端即可退出。 |

首次使用请在设置中安装所需的浏览器内核。内核单独下载。请仅运行可信脚本。

默认构建未经 Apple 公证或 Windows 代码签名，系统可能提示来源未验证。请用发布说明中的 SHA-256 核对下载文件，macOS 可运行 `shasum -a 256 文件名.zip`，Windows 可在 PowerShell 中运行 `Get-FileHash .\Veil-Setup.exe`。建议先备份本地数据。

后续可从“设置 → 关于我们 → 检查更新”选择“立即更新”。保存编辑、关闭窗口并等待任务完成后，应用会自动安装并重启。Windows 更新期间请保持终端打开。
