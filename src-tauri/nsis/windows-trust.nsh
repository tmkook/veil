!include WinVer.nsh
Var VeilFinishText
Var VeilInstallError
Var VeilVerifyCode

!macro NSIS_HOOK_PREFINISHPAGE
  !define MUI_FINISHPAGE_TEXT "$VeilFinishText"
!macroend

Section -VeilRequirements
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastBuild} 17763
    MessageBox MB_ICONSTOP|MB_OK "Veil 需要 64 位 Windows 10 1809 或更高版本。请在 Windows 更新中升级系统后重新安装。" /SD IDOK
    Abort "Unsupported Windows version"
  ${EndIf}

  ; NSIS runs under WOW64. Sysnative points to the same tools that the
  ; installed 64-bit app sees in System32.
  IfFileExists "$WINDIR\Sysnative\tar.exe" veil_time
  IfFileExists "$SYSDIR\tar.exe" veil_time
  MessageBox MB_ICONSTOP|MB_OK "未找到 Windows 解压工具 tar.exe，无法安装 ZIP 内核。请通过 Windows 更新修复系统组件后重新安装。" /SD IDOK
  Abort "Windows tar.exe unavailable"

veil_time:
  ${GetTime} "" "L" $0 $1 $2 $3 $4 $5 $6
  ${If} $2 < 2025
  ${OrIf} $2 >= 2100
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "系统年份异常，请在设置 → 时间和语言 → 日期和时间中开启自动设置时间，立即同步后重试。" /SD IDCANCEL IDRETRY veil_time
    Abort "Invalid system clock"
  ${EndIf}

  ; Schannel can retrieve missing trusted roots under the system policy.
  ; Never modify the trust store or bypass verification. Bing alone cannot
  ; establish whether another service will be reachable.
veil_tls:
  StrCpy $0 "$WINDIR\Sysnative\curl.exe"
  IfFileExists "$0" veil_tls_start
  StrCpy $0 "$SYSDIR\curl.exe"
  IfFileExists "$0" veil_tls_start
  StrCpy $VeilInstallError "系统缺少 curl.exe，无法验证 HTTPS。请运行 Windows 更新。"
  Goto veil_tls_problem
veil_tls_start:
  nsExec::Exec /TIMEOUT=8000 '"$0" --disable --silent --head --connect-timeout 3 --max-time 4 https://www.bing.com/'
  Pop $1
  StrCmp $1 "0" veil_tls_done
  ${If} $1 == "60"
  ${OrIf} $1 == "35"
  ${OrIf} $1 == "77"
    StrCpy $VeilInstallError "Bing 的 TLS 校验失败。请同步系统时间、完成 Windows 更新并检查代理证书。"
  ${Else}
    StrCpy $VeilInstallError "无法连接 Bing。请检查网络、DNS 和代理设置。"
  ${EndIf}
veil_tls_problem:
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/P" $1
  IfErrors +2
  Goto veil_tls_done
  DetailPrint "$VeilInstallError"
  MessageBox MB_ABORTRETRYIGNORE|MB_ICONEXCLAMATION "$VeilInstallError$\r$\n$\r$\n修复后点击重试。若仅 Bing 不可访问，可选择忽略继续安装。下载内核和安装缺失的 WebView2 仍需要网络。" /SD IDIGNORE IDRETRY veil_tls IDIGNORE veil_tls_done
  Abort "Connection check cancelled"
veil_tls_done:
  ClearErrors
SectionEnd

!macro NSIS_HOOK_POSTINSTALL
  ; Exit codes are returned by src/install.rs. Run the actual installed app,
  ; including WebView2 and the first IPC snapshot, without opening remote sessions.
veil_verify:
  DetailPrint "正在验证 Veil 启动和数据目录…"
  ClearErrors
  ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --verify-install' $VeilVerifyCode
  ${If} ${Errors}
    StrCpy $VeilInstallError "无法启动主程序。请检查安装目录权限，以及防护软件是否拦截了 Veil。"
  ${ElseIf} $VeilVerifyCode == 0
    Goto veil_verified
  ${ElseIf} $VeilVerifyCode == 21
    StrCpy $VeilInstallError "无法读写数据或临时目录。请检查磁盘空间、用户目录和 TEMP 的写入权限。"
  ${ElseIf} $VeilVerifyCode == 22
    StrCpy $VeilInstallError "无法读取本地配置。请先备份 %LOCALAPPDATA%\com.tmkook.veil，再检查配置文件和设备 ID。"
  ${ElseIf} $VeilVerifyCode == 25
    StrCpy $VeilInstallError "主界面加载失败。请更新 WebView2，确认程序文件完整。"
  ${Else}
    StrCpy $VeilInstallError "启动失败或超时。请在 Windows 已安装的应用中修复 Microsoft Edge WebView2 Runtime，或从微软官网下载常青版运行时。错误码 $VeilVerifyCode。"
  ${EndIf}
  DetailPrint "$VeilInstallError"
  ${If} $PassiveMode == 1
  ${OrIf} ${Silent}
    Abort "$VeilInstallError"
  ${EndIf}
  MessageBox MB_ICONSTOP|MB_RETRYCANCEL "$VeilInstallError$\r$\n$\r$\n修复后点击重试。取消将停止安装，不会删除个人数据。" /SD IDCANCEL IDRETRY veil_verify
  Abort "$VeilInstallError"
veil_verified:
  StrCpy $VeilFinishText "Veil 已通过启动验证。首次使用请在内核管理中下载浏览器内核。"
  IfFileExists "C:\Program Files\7-Zip\7z.exe" veil_finish
  StrCpy $VeilFinishText "$VeilFinishText$\r$\n$\r$\n建议选择 ZIP 内核。若要使用 EXE 内核，请先将 64 位 7-Zip 安装到 C:\Program Files\7-Zip。"
veil_finish:
!macroend

; Tauri handles missing runtimes before this hook. Never prompt during updates.
!macro NSIS_HOOK_PREINSTALL
  ${IfNot} ${Silent}
  ${AndIf} $PassiveMode != 1
  ${AndIf} $UpdateMode != 1
  ${AndIf} $Webview2Version != ""
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "已检测到 WebView2 $Webview2Version。常青版通常会自动更新。是否运行微软引导程序？微软可能提示已安装。选择“否”继续安装 Veil。" /SD IDNO IDNO veil_guide_done
    InitPluginsDir
    File "/oname=$PLUGINSDIR\VeilWebView2Setup.exe" "${WEBVIEW2BOOTSTRAPPERPATH}"
    ClearErrors
    ExecWait '"$PLUGINSDIR\VeilWebView2Setup.exe" /install' $Webview2InstallExitCode
    ${If} ${Errors}
      MessageBox MB_ICONSTOP "无法启动 WebView2 引导程序。"
      Abort
    ${EndIf}
    veil_guide_done:
  ${EndIf}
!macroend
