/** @jsxImportSource hono/jsx/dom */
import { useState } from "hono/jsx/dom";
import { Check, Info, Play, ShieldCheck } from "lucide";
import type { Snapshot, Report } from "@/shared/contracts";
import { submitProfile } from "../api";
import type { Translate } from "../types";
import type { Child } from "hono/jsx";
import { icon } from "../components/icon";

type Props = {
  visible: boolean;
  data: Snapshot;
  dirtyId: string;
  t: Translate;
  message: (code: string) => string;
  children: Child;
};

export function Diagnostics({
  visible,
  data,
  dirtyId,
  t,
  message,
  children,
}: Props) {
  const [target, setTarget] = useState("");
  const [pending, setPending] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  if (!visible) return null;
  const profile = data.profiles.find((p) => p.id === target);
  const dirty = !!profile && dirtyId === target;

  const disabled = pending || !profile || dirty;
  async function run() {
    if (disabled) return;
    setPending(true);
    setReport(null);
    setError("");
    try {
      const response = await submitProfile(
        encodeURIComponent(target),
        "inspect",
        { details: "1" },
      );
      const result = await response.json();
      if (!response.ok || !result.report) {
        const code = result.error || "";
        setError(
          code === "engine-missing" || code.startsWith("load-")
            ? message(code)
            : t(
                "自检失败，请检查内核和窗口状态。",
                "Check the engine and profile status, then retry.",
              ),
        );
        return;
      }
      setReport(result.report);
    } catch {
      setError(
        t(
          "无法连接本地服务，请重试。",
          "Local service unavailable. Try again.",
        ),
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <div class="diagnostics">
      <section>
        <h3>{t("环境检测", "Environment checks")}</h3>
        {children}
      </section>
      <section>
        <h3>{t("指纹自检", "Fingerprint check")}</h3>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run();
          }}
        >
          <div class="fieldGroup">
            <label for="diagnostic-profile">{t("目标窗口", "Profile")}</label>
            <div class="inlineField">
              <select
                id="diagnostic-profile"
                class="select"
                name="diagnosticProfile"
                value={profile?.id || ""}
                required
                disabled={pending || !data.profiles.length}
                onChange={(e) => {
                  setTarget((e.currentTarget as HTMLSelectElement).value);
                  setReport(null);
                  setError("");
                }}
              >
                <option value="">
                  {data.profiles.length
                    ? t("请选择已保存的窗口", "Select a saved profile")
                    : t("请先创建窗口", "Create a profile first")}
                </option>
                {data.profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.tag ? p.tag + " / " : ""}
                    {p.name}
                    {data.active.includes(p.id)
                      ? t(" · 已打开", " · Open")
                      : ""}
                  </option>
                ))}
              </select>
              <button class="btn primary" disabled={disabled} type="submit">
                {icon(Play)}
                {pending
                  ? t("自检中…", "Checking…")
                  : t("执行自检", "Run check")}
              </button>
            </div>
          </div>
        </form>
        {dirty && (
          <p>
            {t(
              "请先保存或取消该窗口的修改。",
              "Save or discard edits to this profile first.",
            )}
          </p>
        )}
        {profile && error && <p role="alert">{error}</p>}
        {profile && report && <ReportView report={report} t={t} />}
      </section>
    </div>
  );
}

function ReportView({ report, t }: { report: Report; t: Translate }) {
  const {
    differences,
    values: { gpu, stealth },
  } = report;
  return (
    <div class="diagSummary" aria-live="polite">
      <h4>{report.profile}</h4>
      <div class="diagBadges">
        <span class={differences.length ? "diagWarn" : "diagPass"}>
          {icon(differences.length ? Info : Check, 14)}
          {differences.length
            ? differences.length + t(" 项参数差异", " differences")
            : t("参数核对一致", "All parameters matched")}
        </span>
        {stealth && (
          <span class={stealth.passed ? "diagPass" : "diagWarn"}>
            {icon(ShieldCheck, 14)}
            {t("环境检查 ", "Environment checks ")}
            {stealth.score}
          </span>
        )}
        {gpu?.renderer && <span class="diagNeutral">GPU · {gpu.renderer}</span>}
      </div>
      {report.fontFallback && (
        <p>
          {t("实际渲染字体为 ", "Rendered fonts ")}
          {report.renderedFonts?.join(", ")}
        </p>
      )}
      <details>
        <summary>{t("完整报告", "Full report")}</summary>
        <pre>{JSON.stringify(report, null, 2)}</pre>
      </details>
    </div>
  );
}
