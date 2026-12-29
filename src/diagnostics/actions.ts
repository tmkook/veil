import { join } from "node:path";
import { type PreflightActionType } from "./preflight";
export async function runPreflightAction(
  action: PreflightActionType,
  platform = process.platform,
): Promise<boolean> {
  if (action === "open_time_settings") {
    try {
      if (platform === "win32") {
        Bun.spawn([
          "rundll32.exe",
          "url.dll,FileProtocolHandler",
          "ms-settings:dateandtime",
        ]).unref();
        return true;
      }
      if (platform === "darwin") {
        Bun.spawn([
          "open",
          "x-apple.systempreferences:com.apple.Date-Time-Settings.extension",
        ]).unref();
        return true;
      }
    } catch {}
    return false;
  }

  if (action === "windows_update" && platform === "win32") {
    try {
      Bun.spawn([
        "rundll32.exe",
        "url.dll,FileProtocolHandler",
        "ms-settings:windowsupdate",
      ]).unref();
      return true;
    } catch {
      return false;
    }
  }

  if (action === "fix_windows_root_certs" && platform === "win32") {
    const systemRoot = process.env.SystemRoot || "C:\\Windows";
    const powershell = join(
      systemRoot,
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    );
    const script = [
      "$sst = Join-Path $env:TEMP 'veil_roots.sst'",
      "certutil -generateSSTFromWU $sst",
      "if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }",
      "certutil -addstore -f Root $sst",
      "$code = $LASTEXITCODE",
      "Remove-Item -LiteralPath $sst -Force -ErrorAction SilentlyContinue",
      "exit $code",
    ].join("\r\n");
    const encoded = Buffer.from(script, "utf16le").toString("base64");
    try {
      const proc = Bun.spawn(
        [
          powershell,
          "-NoProfile",
          "-ExecutionPolicy",
          "Bypass",
          "-Command",
          `$p = Start-Process -FilePath "powershell.exe" -Verb RunAs -Wait -PassThru -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", "${encoded}"); exit $p.ExitCode`,
        ],
        { stdout: "ignore", stderr: "ignore" },
      );
      const timer = setTimeout(() => proc.kill(), 90000);
      const code = await proc.exited;
      clearTimeout(timer);
      return code === 0;
    } catch {
      return false;
    }
  }

  return false;
}
