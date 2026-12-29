/** @jsxImportSource hono/jsx/dom */
import { postJson } from "../api";
import { textInput } from "../components/text-input";
import { ListChecks, Play, X } from "lucide";
import { useLayoutEffect, useState } from "hono/jsx/dom";
import type { Snapshot } from "@/shared/contracts";
import type { Draft, Translate } from "../types";
import type { Field } from "@/automation/scripts";
import { icon } from "../components/icon";
import { scriptDesc, scriptTitle, type ScriptItem } from "../settings/scripts";

type Profile = Snapshot["profiles"][number];
type ScriptRunSummary = {
  durationMs?: number;
  logs?: Array<{ level: string; elapsedMs: number; message: string }>;
  resultText: string;
};

type Props = {
  profile: Profile | undefined;
  active: boolean;
  script: ScriptItem | undefined;
  onClose: () => void;
  setData: (fn: (prev: Snapshot) => Snapshot) => void;
  t: Translate;
  message: (code: string) => string;
  onPendingChange: (pending: boolean) => void;
};

function renderScriptField(key: string, f: Field) {
  const reqMark =
    f.required || f.type === "number" || f.type === "integer" ? (
      <em> *</em>
    ) : null;
  if (f.type === "boolean") {
    return (
      <label class="toggle scriptToggle" key={key}>
        <input
          class="checkbox"
          type="checkbox"
          name={"param." + key}
          checked={f.default === true}
        />
        <span>
          {f.title}
          {f.description && <small class="fieldDesc"> · {f.description}</small>}
        </span>
      </label>
    );
  }
  if (f.enum?.length) {
    return (
      <label key={key}>
        {f.title}
        {reqMark}
        <select
          class="select"
          name={"param." + key}
          value={String(f.default ?? f.enum[0])}
        >
          {f.enum.map((opt) => (
            <option value={opt}>{opt}</option>
          ))}
        </select>
      </label>
    );
  }
  if (f.format === "textarea") {
    return (
      <label key={key}>
        {f.title}
        {reqMark}
        <textarea
          {...textInput}
          class="textarea"
          rows={3}
          name={"param." + key}
          required={Boolean(f.required)}
          maxLength={f.maxLength}
          placeholder={f.placeholder || ""}
          value={String(f.default ?? "")}
        />
      </label>
    );
  }
  const inputType =
    f.type === "number" || f.type === "integer"
      ? "number"
      : f.format === "date"
        ? "date"
        : f.format === "url"
          ? "url"
          : f.format === "email"
            ? "email"
            : "text";
  return (
    <label key={key}>
      {f.title}
      {reqMark}
      <input
        {...textInput}
        class="input"
        type={inputType}
        step={
          f.type === "integer" ? "1" : f.type === "number" ? "any" : undefined
        }
        min={f.min}
        max={f.max}
        maxLength={f.maxLength}
        pattern={f.pattern}
        placeholder={f.placeholder || ""}
        required={
          Boolean(f.required) || f.type === "number" || f.type === "integer"
        }
        name={"param." + key}
        value={String(f.default ?? "")}
      />
    </label>
  );
}

export function AutomationDialog({
  profile,
  active,
  script,
  onClose,
  setData,
  t,
  message,
  onPendingChange,
}: Props) {
  const [headless, setHeadless] = useState(false);
  const [closeAfter, setCloseAfter] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [runResult, setRunResult] = useState<ScriptRunSummary | null>(null);

  function resetState() {
    setHeadless(false);
    setCloseAfter(false);
    setError("");
    setRunResult(null);
  }

  useLayoutEffect(() => {
    const dialog =
      document.querySelector<HTMLDialogElement>("#automationDialog");
    if (!dialog) return;
    if (profile && script) {
      resetState();
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [profile?.id, script?.id]);

  function closeDialog() {
    if (pending) return;
    document.querySelector<HTMLDialogElement>("#automationDialog")?.close();
  }

  async function runScript(params: Draft) {
    if (pending || !profile || !script) return;
    setPending(true);
    onPendingChange(true);
    setError("");
    setRunResult(null);
    try {
      const r = await postJson("/scripts", {
        action: "run",
        id: script.id,
        hash: script.hash,
        profileId: profile.id,
        headless,
        closeAfter,
        params,
      });
      const result = await r.json();
      if (!r.ok) throw Error(message(result.error));
      const s = result.report.script;
      setRunResult({
        durationMs: s.durationMs,
        logs: s.logs,
        resultText: JSON.stringify(
          { status: s.status, result: s.result },
          null,
          2,
        ),
      });
      setData((old) => ({
        ...old,
        states: result.states,
        active: result.active,
        tasks: result.tasks,
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : message("script-failed"));
    } finally {
      setPending(false);
      onPendingChange(false);
    }
  }

  const desc = script ? scriptDesc(script, t) : "";
  const headlessBlocked = headless && active;

  return (
    <dialog
      id="automationDialog"
      aria-labelledby="automation-title"
      onCancel={(e: Event) => {
        if (pending) e.preventDefault();
      }}
      onClose={() => {
        resetState();
        onClose();
      }}
    >
      {profile && script && (
        <>
          <h2 id="automation-title">
            {icon(ListChecks, 20)}
            <span>{scriptTitle(script, t)}</span>
            <span class="sectionTag">{profile.name}</span>
            <button
              type="button"
              class="btn help"
              data-variant="ghost"
              disabled={pending}
              aria-label={t("关闭", "Close")}
              onClick={closeDialog}
            >
              {icon(X)}
            </button>
          </h2>
          <div class="automationBody">
            {desc && <p class="automationDesc">{desc}</p>}
            <form
              key={script.hash}
              onSubmit={(e) => {
                e.preventDefault();
                void runScript(
                  Object.fromEntries(
                    new FormData(e.currentTarget as HTMLFormElement),
                  ) as Draft,
                );
              }}
            >
              {Object.keys(script.fields).length > 0 && (
                <div class="grid">
                  {Object.entries(script.fields).map(([k, f]) =>
                    renderScriptField(k, f),
                  )}
                </div>
              )}
              <div class="scriptTools">
                <label class="toggle">
                  <input
                    type="checkbox"
                    checked={headless}
                    disabled={pending}
                    onChange={() => setHeadless(!headless)}
                  />
                  {t("无头运行", "Headless")}
                </label>
                <label class="toggle">
                  <input
                    type="checkbox"
                    disabled={pending || headless}
                    checked={headless || closeAfter}
                    onChange={() => setCloseAfter(!closeAfter)}
                  />
                  {t("执行后关闭", "Close after run")}
                </label>
              </div>
              {headlessBlocked && (
                <p role="alert" class="automationHint">
                  {t(
                    "当前窗口已打开，无头运行需先关闭窗口。",
                    "Profile is open. Close it first to run headless.",
                  )}
                </p>
              )}
              <div class="keyActions">
                <button
                  type="button"
                  class="btn"
                  data-variant="outline"
                  disabled={pending}
                  onClick={closeDialog}
                >
                  {t("关闭", "Close")}
                </button>
                <button
                  class="btn primary"
                  type="submit"
                  disabled={pending || headlessBlocked}
                >
                  {icon(Play)}
                  {pending ? t("执行中…", "Running…") : t("开始执行", "Run")}
                </button>
              </div>
            </form>
            {error && <p role="alert">{error}</p>}
            {runResult && (
              <div class="resultPanel">
                <strong>
                  {t("运行结果", "Result")} · {runResult.durationMs} ms
                </strong>
                <pre>
                  {runResult.logs?.map((l) => l.message).join("\n")}
                  {runResult.logs?.length ? "\n" : ""}
                  {runResult.resultText}
                </pre>
              </div>
            )}
          </div>
        </>
      )}
    </dialog>
  );
}
