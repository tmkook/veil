/** @jsxImportSource hono/jsx/dom */
import { postJson } from "../api";
import { useLayoutEffect, useState } from "hono/jsx/dom";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Wrench,
  X,
  XCircle,
} from "lucide";
import type {
  PreflightActionType,
  PreflightItem,
  PreflightReport,
} from "@/diagnostics/preflight";
import type { Translate } from "../types";
import { icon } from "../components/icon";

type Props = {
  inline?: boolean;
  open?: boolean;
  report: PreflightReport | null;
  checking: boolean;
  lang: string;
  t: Translate;
  onClose?: () => void;
  onRecheck: () => Promise<void>;
  onOpenEngines: () => void;
  setNotice: (text: string) => void;
};

export function PreflightDialog({
  inline = false,
  open,
  report,
  checking,
  lang,
  t,
  onClose,
  onRecheck,
  onOpenEngines,
  setNotice,
}: Props) {
  const [fixingId, setFixingId] = useState("");
  const [copiedId, setCopiedId] = useState("");

  useLayoutEffect(() => {
    if (inline) return;
    const dialog =
      document.querySelector<HTMLDialogElement>("#preflightDialog");
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, inline]);

  function closeDialog() {
    if (inline || fixingId) return;
    document.querySelector<HTMLDialogElement>("#preflightDialog")?.close();
  }

  async function runFix(item: PreflightItem) {
    const action = item.actionType;
    if (!action || action === "none" || fixingId) return;
    if (action === "open_engines") {
      closeDialog();
      onOpenEngines();
      return;
    }
    setFixingId(item.id);
    try {
      const res = await postJson("/preflight/fix", { action } satisfies {
        action: PreflightActionType;
      });
      const result = (await res.json().catch(() => ({ ok: false }))) as {
        ok?: boolean;
      };
      if (action === "fix_windows_root_certs") {
        setNotice(
          result.ok
            ? t(
                "系统根证书已更新，正在重新检测…",
                "Root certificates updated. Re-checking…",
              )
            : t(
                "自动更新未完成，请复制命令在管理员终端执行。",
                "Automatic repair did not finish. Copy the command to run as Administrator.",
              ),
        );
        await onRecheck();
      } else if (result.ok) {
        setNotice(
          t(
            "已打开系统设置，完成后请点击重新检测。",
            "Opened system settings. Click Re-check when done.",
          ),
        );
      } else {
        setNotice(
          t(
            "无法自动打开系统设置，请按下方步骤手动操作。",
            "Could not open system settings. Follow the steps below.",
          ),
        );
      }
    } finally {
      setFixingId("");
    }
  }

  async function copyCommand(item: PreflightItem) {
    if (!item.copyText) return;
    try {
      await navigator.clipboard.writeText(item.copyText);
      setCopiedId(item.id);
      setTimeout(
        () => setCopiedId((old) => (old === item.id ? "" : old)),
        1800,
      );
    } catch {
      setNotice(t("复制失败，请手动复制。", "Copy failed."));
    }
  }

  const isZh = lang === "zh";
  const blocking = (report?.failedCount ?? 0) > 0;

  const summary = report ? (
    <div
      class={
        "preflightSummary " +
        (report.failedCount > 0
          ? "isFail"
          : report.warningCount > 0
            ? "isWarn"
            : "isPass")
      }
    >
      <strong>
        {report.failedCount > 0
          ? t(
              `发现 ${report.failedCount} 项环境异常，建议修复后使用`,
              `${report.failedCount} blocking issue(s) found`,
            )
          : report.warningCount > 0
            ? t(
                `环境基本就绪（${report.warningCount} 项提醒）`,
                `Environment ready with ${report.warningCount} warning(s)`,
              )
            : t("所有启动环境检测均已通过", "All environment checks passed")}
      </strong>
      <small>
        {t(
          `${report.passedCount} 通过 · ${report.warningCount} 提醒 · ${report.failedCount} 异常`,
          `${report.passedCount} passed · ${report.warningCount} warnings · ${report.failedCount} failed`,
        )}
      </small>
    </div>
  ) : null;

  const list = report ? (
    <div class="preflightList">
      {report.items.map((item) => {
        const title = isZh ? item.title : item.titleEn;
        const itemSummary = isZh ? item.summary : item.summaryEn;
        const detail = isZh ? item.detail : item.detailEn;
        const steps = isZh ? item.steps : item.stepsEn;
        const actionLabel = isZh ? item.actionLabel : item.actionLabelEn;
        const copyLabel = isZh ? item.copyLabel : item.copyLabelEn;
        const statusIcon =
          item.status === "passed"
            ? CheckCircle2
            : item.status === "warning"
              ? AlertTriangle
              : XCircle;
        return (
          <div
            key={item.id}
            class={`preflightCard status-${item.status}${item.actionType === "open_engines" ? " preflightDownload" : ""}`}
          >
            <div class="preflightHead">
              <span class="preflightIcon">{icon(statusIcon, 17)}</span>
              <div class="preflightTitleWrap">
                <strong>{title}</strong>
                <span class="preflightMsg">{itemSummary}</span>
              </div>
            </div>
            {detail && <p class="preflightDetail">{detail}</p>}
            {steps && steps.length > 0 && (
              <ol class="preflightSteps">
                {steps.map((step, idx) => (
                  <li key={idx}>{step}</li>
                ))}
              </ol>
            )}
            {((item.actionType && item.actionType !== "none" && actionLabel) ||
              item.copyText) && (
              <div class="preflightActions">
                {item.actionType &&
                  item.actionType !== "none" &&
                  actionLabel && (
                    <button
                      type="button"
                      class="btn primary"
                      disabled={Boolean(fixingId) || checking}
                      onClick={() => void runFix(item)}
                    >
                      {icon(
                        item.actionType === "open_engines" ? Download : Wrench,
                        14,
                      )}
                      {fixingId === item.id
                        ? t("处理中…", "Working…")
                        : actionLabel}
                    </button>
                  )}
                {item.copyText && (
                  <button
                    type="button"
                    class="btn"
                    data-variant="outline"
                    disabled={Boolean(fixingId)}
                    onClick={() => void copyCommand(item)}
                  >
                    {icon(Copy, 14)}
                    {copiedId === item.id
                      ? t("已复制", "Copied")
                      : copyLabel || t("复制命令", "Copy command")}
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  ) : null;

  const recheckButton = (
    <button
      type="button"
      class={inline ? "btn primary" : "btn"}
      data-variant={inline ? undefined : "outline"}
      disabled={checking || Boolean(fixingId)}
      onClick={() => void onRecheck()}
    >
      {icon(RefreshCw, inline ? undefined : 14)}
      {checking ? t("检测中…", "Checking…") : t("重新检测", "Re-check")}
    </button>
  );

  if (inline) {
    return (
      <div class="preflightBody" aria-live="polite">
        <div class="inlineField preflightRow">
          {summary ?? (
            <div class="preflightSummary isLoading">
              <span>
                {checking
                  ? t("正在检测本地运行环境…", "Checking local environment…")
                  : t(
                      "未获取到检测结果，请重新检测。",
                      "No results. Run the checks again.",
                    )}
              </span>
            </div>
          )}
          {recheckButton}
        </div>
        {report && (
          <details class="preflightDetails">
            <summary>{t("完整报告", "Full report")}</summary>
            {list}
          </details>
        )}
      </div>
    );
  }

  const body = (
    <div class="preflightBody">
      {report ? (
        <>
          {summary}
          {list}
        </>
      ) : (
        <p class="preflightLoading">
          {checking
            ? t("正在检测本地运行环境…", "Checking local environment…")
            : t(
                "未获取到检测结果，请重新检测。",
                "No results. Run the checks again.",
              )}
        </p>
      )}
      <div class="preflightFooter">
        {recheckButton}
        <button
          type="button"
          class={blocking ? "btn" : "btn primary"}
          data-variant={blocking ? "outline" : undefined}
          disabled={Boolean(fixingId)}
          onClick={closeDialog}
        >
          {blocking ? t("忽略并继续", "Continue anyway") : t("完成", "Done")}
        </button>
      </div>
    </div>
  );
  return (
    <dialog
      id="preflightDialog"
      aria-labelledby="preflight-title"
      onCancel={(e: Event) => {
        if (fixingId) e.preventDefault();
      }}
      onClose={onClose}
    >
      <h2 id="preflight-title">
        {icon(blocking ? ShieldAlert : ShieldCheck, 20)}
        <span>{t("启动环境检测", "Environment preflight")}</span>
        <button
          type="button"
          class="btn help"
          data-variant="ghost"
          disabled={Boolean(fixingId)}
          aria-label={t("关闭", "Close")}
          onClick={closeDialog}
        >
          {icon(X)}
        </button>
      </h2>
      {body}
    </dialog>
  );
}
