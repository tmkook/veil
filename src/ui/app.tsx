/** @jsxImportSource hono/jsx/dom */
import { usePoll } from "./hooks/use-poll";
import { useMemo, useState, useEffect } from "hono/jsx/dom";
import {
  Fingerprint,
  Plus,
  Copy,
  RotateCcw,
  Trash2,
  Check,
  Sun,
  Moon,
  Settings,
  Download,
  ChevronRight,
  Play,
  Square,
  Menu,
  PanelLeft,
} from "lucide";
import type { Snapshot, Activity } from "@/shared/contracts";
import { useReleaseCheck } from "./settings/updates";
import { About } from "./settings/about";
import { Diagnostics } from "./settings/diagnostics";
import { RemoteSettings } from "./settings/remote";
import { EngineSettings } from "./settings/engines";
import { useScriptLibrary } from "./settings/scripts";
import { AutomationDialog } from "./automation/dialog";
import { PreflightDialog } from "./diagnostics/preflight-dialog";

import type { Draft } from "./types";
import { icon } from "./components/icon";
import { ProfileEditor } from "./profiles/editor";
import { freshSeed } from "@/devices/seed";
import { useLastUsed } from "./profiles/last-used";
import { ProfileList } from "./profiles/list";
import { profileDraft } from "./profiles/draft";
import { GeneralSettings, useLoginItem } from "./settings/general";
import { errorMessage } from "./messages";
import { cancelTask, submitProfile } from "./api";

import { AutomationMenu } from "./automation/menu";
import { SettingsDialog } from "./settings/dialog";
import { TaskHistory } from "./profiles/task-history";
import { useDesktopMenu } from "./hooks/use-desktop-menu";
import { useNotice } from "./hooks/use-notice";
import { usePreferences } from "./hooks/use-preferences";
import { usePreflight } from "./diagnostics/use-preflight";
type Profile = Snapshot["profiles"][number];

export function App({ initial }: { initial: Snapshot }) {
  const [data, setData] = useState(initial);
  const {
    lang,
    setLang,
    theme,
    setTheme,
    mode,
    setMode,
    dark,
    collapsed,
    setCollapsed,
    t,
  } = usePreferences();
  const [notice, setNotice] = useNotice();
  const release = useReleaseCheck(data.version, t, setNotice);
  const [section, setSection] = useState("general");
  const login = useLoginItem();
  const { sendLaunchAtLogin } = login;
  const [engines, setEngines] = useState(initial.engines);
  const [drawer, setDrawer] = useState(false);
  const [query, setQuery] = useState("");
  const [id, setId] = useState(initial.profiles[0]?.id || "");
  const draft = (p?: Profile) => profileDraft(p, engines.preferred);
  const [form, setForm] = useState(() => draft(initial.profiles[0]));
  const [previous, setPrevious] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [automationScriptId, setAutomationScriptId] = useState("");
  const [automationPending, setAutomationPending] = useState(false);
  useEffect(() => {
    void sendLaunchAtLogin("status");
  }, []);
  const {
    preflight,
    preflightOpen,
    setPreflightOpen,
    preflightChecking,
    runEnvPreflight,
  } = usePreflight();

  function showSection(next: string) {
    setSection(next);
    if (next === "general") void sendLaunchAtLogin("status");
    const dialog = document.querySelector<HTMLDialogElement>("#settings")!;
    if (!dialog.open) dialog.showModal();
  }

  function syncEngines(next: Snapshot["engines"], replace?: string) {
    const previous = engines.preferred;
    if (!current && (replace || !engines.entries.some((e) => e.ready))) {
      setForm((old) =>
        old.engine === (replace ?? previous) && old.engine !== next.preferred
          ? { ...old, engine: next.preferred }
          : old,
      );
    }
    setEngines(next);
  }
  usePoll<Snapshot["engines"]>(
    section === "engines" || (engines.job && !engines.job.error)
      ? "/engines"
      : null,
    syncEngines,
  );
  async function cancelQueuedTask(taskId: string) {
    try {
      const res = await cancelTask(taskId);
      if (!res.ok) return;
      const updated = await res.json();
      setData((old) => ({
        ...old,
        tasks: (old.tasks || []).map((x) =>
          x.taskId === taskId ? updated : x,
        ),
      }));
    } catch {}
  }

  const current = data.profiles.find((p) => p.id === id);
  const active = data.active.includes(id);
  const inTask = ["executing", "warming", "queued", "closing"].includes(
    data.states[id]?.state,
  );

  const baseline = useMemo(() => draft(current), [current, engines.preferred]);
  const dirty = Object.keys(form).some((key) => form[key] !== baseline[key]);
  usePoll<Activity>(
    busy ? null : "/active?profiles=" + data.profileRevision,
    (activity) => {
      setData((old) => ({ ...old, ...activity }));
      if (!activity.profiles || !current) return;
      const updated = activity.profiles.find((p) => p.id === id);
      if (!updated) {
        // Keep an unsaved draft editable as a new profile.
        setId(dirty ? "new" : "");
        setPrevious("");
        if (!dirty) setForm(draft());
        setNotice(t("当前窗口已被删除", "This profile was removed"));
        return;
      }
      if (current.name !== updated.name || current.tag !== updated.tag) {
        setForm((old) => ({
          ...old,
          name: old.name === current.name ? updated.name : old.name,
          tag: old.tag === current.tag ? updated.tag : old.tag,
        }));
      }
    },
  );

  function patch(fields: Draft) {
    setForm({ ...form, ...fields });
    setError("");
  }

  async function closeAllProfiles() {
    try {
      const res = await fetch("/close-all", { method: "POST" });
      if (!res.ok) return;
      const result = (await res.json()) as Pick<
        Snapshot,
        "active" | "states" | "tasks" | "nativeAgents" | "remote"
      > & { closed: number };
      const { closed, ...nextActivity } = result;
      setData((old) => ({ ...old, ...nextActivity }));
      setNotice(
        closed > 0
          ? t(
              `已关闭 ${closed} 个浏览器窗口`,
              `Closed ${closed} browser windows`,
            )
          : t("当前没有运行中的窗口", "No running browser windows"),
      );
    } catch {}
  }

  useDesktopMenu({
    openSettings: () => showSection("general"),
    newProfile: () => {
      document.querySelector<HTMLDialogElement>("#settings")?.close();
      select("new");
    },
    closeAll: () => {
      void closeAllProfiles();
    },
  });

  function select(
    next: string,
    values = draft(data.profiles.find((p) => p.id === next)),
    force = false,
  ) {
    if (busy && !force) return;
    if (
      !force &&
      dirty &&
      !confirm(t("放弃未保存的更改？", "Discard unsaved changes?"))
    )
      return;
    if (next === "new" && id !== "new") setPrevious(id);
    setForm(values);
    setId(next);
    setError("");

    setDrawer(false);
    document.querySelector("main")?.scrollTo(0, 0);
  }

  function cancel() {
    select(id === "new" ? previous : "", undefined, true);
  }

  function newSeed() {
    return String(
      freshSeed(
        new Set([...data.profiles.map((p) => p.seed), Number(form.seed)]),
      ),
    );
  }

  function duplicate() {
    const name = form.name.trim() || t("未命名", "Untitled");
    select(
      "new",
      {
        ...form,
        seed: newSeed(),
        ...(!engines.entries.some((e) => e.id === form.engine) && {
          engine: engines.preferred,
        }),
        name: name.slice(0, 57) + t(" 副本", " copy"),
      },
      true,
    );
  }

  const message = (code: string) => errorMessage(code, t);

  const scripts = useScriptLibrary(
    data,
    setData,
    t,
    message,
    section === "scripts",
  );
  async function request(action: string, fields: Draft = {}) {
    if (busy) return;
    if (action === "delete") {
      if (
        !confirm(
          current
            ? t(
                "永久删除此窗口及其本地登录数据？",
                "Permanently delete this profile and its local browser data?",
              )
            : t("删除这份草稿？", "Delete this draft?"),
        )
      )
        return;
      if (!current) {
        cancel();
        return;
      }
    }
    setBusy(true);
    setError("");
    try {
      const res = await submitProfile(current ? id : "create", action, fields);
      const result = await res.json();
      if (!res.ok) {
        if (result.error === "seed-used")
          throw Error(
            t(
              "该种子已被其他窗口使用，请换一个。",
              "Seed already in use. Choose another.",
            ),
          );
        if (result.error === "seed-invalid")
          throw Error(
            t(
              "请输入 10000 到 99999 之间的整数。",
              "Use a whole number from 10000 to 99999.",
            ),
          );
        if (result.error === "engine-incompatible")
          throw Error(
            t(
              "Firefox 不支持移动布局。",
              "Firefox does not support mobile layout.",
            ),
          );
        if (
          result.error === "engine-missing" ||
          /^(script|entry|load|proxy)-/.test(result.error)
        )
          throw Error(message(result.error));
        if (result.error === "active")
          throw Error(
            t(
              "请先关闭浏览器并等待任务完成。",
              "Close this browser and wait for tasks to finish.",
            ),
          );
        throw Error(
          action === "save"
            ? t(
                "请检查名称、网址、代理、语言、时区、字体与 UA。",
                "Check name, URL, proxy, locale, time zone, font and UA.",
              )
            : t(
                "操作失败，请检查内核和窗口状态。",
                "Operation failed. Check the engine and profile status.",
              ),
        );
      }
      setData(result);
      syncEngines(result.engines);
      if (action === "save" || action === "delete") {
        const next =
          action === "delete"
            ? result.profiles[0]?.id || ""
            : result.created || id;
        select(
          next,
          draft(result.profiles.find((p: Profile) => p.id === next)),
          true,
        );
        setQuery("");
        setNotice(
          action === "delete"
            ? t("窗口已删除", "Profile deleted")
            : t("配置已保存", "Profile saved"),
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error");
      document.querySelector("main")?.scrollTo(0, 0);
    } finally {
      setBusy(false);
    }
  }

  const lastUsedTime = useLastUsed(data, lang, t);
  const profileTasks = (data.tasks || []).filter((x) => x.profileId === id);
  const create = (
    <button
      class="btn primary create"
      disabled={busy}
      onClick={() => select("new")}
    >
      {icon(Plus, 18)}
      {t("创建窗口", "New profile")}
    </button>
  );
  const needsEngine = !engines.entries.some((e) => e.ready);
  const setupIssue = !engines.writable
    ? t(
        "无法写入窗口或内核目录，请检查目录权限。",
        "Check write permissions for the profile and engine folders.",
      )
    : !engines.entries.length
      ? t("当前平台没有兼容内核", "No compatible engine for this platform") +
        " · " +
        engines.platform
      : needsEngine
        ? t(
            "未检测到可用内核，请先下载浏览器内核。",
            "No usable engine found. Download a browser engine to get started.",
          )
        : "";
  const title = current?.name || t("创建窗口", "Create profile");

  return (
    <div
      class={
        "shell " + (drawer ? "expanded " : "") + (collapsed ? "collapsed" : "")
      }
      inert={release.phase === "installing" ? true : undefined}
      data-update-blocked={
        scripts.editing ||
        scripts.pending ||
        automationPending ||
        busy ||
        (id && dirty)
          ? "true"
          : undefined
      }
    >
      {drawer && (
        <button
          class="scrim"
          aria-label="Close"
          onClick={() => setDrawer(false)}
        />
      )}
      <ProfileList
        data={data}
        lang={lang}
        id={id}
        t={t}
        query={query}
        busy={busy}
        setQuery={setQuery}
        select={select}
        showSection={showSection}
        setDrawer={setDrawer}
      />
      <article>
        <header>
          <button
            class="mobile"
            aria-label="Menu"
            onClick={() => setDrawer(true)}
          >
            {icon(Menu, 20)}
          </button>
          <div class="crumb">
            <button
              type="button"
              class="btn sidebarToggle"
              data-variant="ghost"
              aria-label={
                collapsed
                  ? t("展开侧边栏", "Expand sidebar")
                  : t("折叠侧边栏", "Collapse sidebar")
              }
              title={
                collapsed
                  ? t("展开侧边栏", "Expand sidebar")
                  : t("折叠侧边栏", "Collapse sidebar")
              }
              aria-expanded={!collapsed ? "true" : "false"}
              onClick={() => setCollapsed(!collapsed)}
            >
              {icon(PanelLeft, 18)}
            </button>
            {t("窗口", "Profiles")}{" "}
            {id && (
              <>
                {icon(ChevronRight, 14)}
                <strong>{title}</strong>
              </>
            )}
          </div>
          <button
            class="btn quickMode"
            data-variant="ghost"
            aria-label={
              dark
                ? t("切换到白色", "Switch to light")
                : t("切换到黑色", "Switch to dark")
            }
            onClick={() => setMode(dark ? "light" : "dark")}
          >
            {icon(dark ? Sun : Moon, 19)}
          </button>
          <button
            class="btn settings"
            aria-label={t("设置", "Settings")}
            data-variant="ghost"
            onClick={() => showSection("general")}
          >
            {icon(Settings, 19)}
          </button>
          <SettingsDialog t={t} section={section} setSection={setSection}>
            {scripts.panel}
            {section === "general" && (
              <GeneralSettings
                t={t}
                lang={lang}
                theme={theme}
                mode={mode}
                setLang={setLang}
                setTheme={setTheme}
                setMode={setMode}
                login={login}
                accelerator={data.accelerator}
                setAccelerator={(accelerator) =>
                  setData((old) => ({ ...old, accelerator }))
                }
              />
            )}
            {section === "engines" && (
              <EngineSettings
                t={t}
                engines={engines}
                syncEngines={syncEngines}
                setNotice={setNotice}
              />
            )}
            {section === "remote" && <RemoteSettings t={t} />}
            <Diagnostics
              visible={section === "diagnostics"}
              data={data}
              t={t}
              dirtyId={dirty ? id : ""}
              message={message}
            >
              <PreflightDialog
                inline
                report={preflight}
                checking={preflightChecking}
                lang={lang}
                t={t}
                onRecheck={() => runEnvPreflight(false)}
                onOpenEngines={() => showSection("engines")}
                setNotice={setNotice}
              />
            </Diagnostics>
            {section === "updates" && (
              <About
                release={release}
                version={data.version}
                projectUrl={data.projectUrl}
                t={t}
              />
            )}
          </SettingsDialog>
        </header>
        {(preflight?.failedCount || setupIssue) && (
          <div
            class="setupNotice"
            role="region"
            aria-label={t("环境检查", "Environment check")}
          >
            <span>
              {preflight?.failedCount
                ? t(
                    `启动环境检测发现 ${preflight.failedCount} 项异常，可能影响内核下载或窗口运行。`,
                    `Environment preflight found ${preflight.failedCount} issue(s).`,
                  )
                : setupIssue}
            </span>
            {preflight?.failedCount ? (
              <button
                class="btn primary"
                onClick={() => {
                  setPreflightOpen(true);
                  void runEnvPreflight(false);
                }}
              >
                {t("查看并修复", "Inspect & fix")}
              </button>
            ) : (
              engines.writable &&
              engines.entries.length > 0 && (
                <button
                  class="btn primary"
                  onClick={() => showSection("engines")}
                >
                  {icon(Download, 15)}
                  {t("下载内核", "Download engine")}
                </button>
              )
            )}
          </div>
        )}
        <main>
          {!id ? (
            <div class="empty">
              <div class="art">
                <div class="window">
                  <b>● ● ●</b>
                  {icon(Fingerprint, 54)}
                </div>
              </div>
              <h1>{t("管理浏览器窗口", "Browser profiles")}</h1>
              <p>
                {t(
                  "创建窗口，独立保存设备设置、代理和登录状态。",
                  "Each profile keeps its own device settings, proxy and sign-in state.",
                )}
              </p>
              {create}
            </div>
          ) : (
            <div class="content">
              <div class="top stickyTop">
                <div class="titleWrap">
                  <h1>{title}</h1>
                  {dirty && (
                    <span class="dirtyBadge">{t("未保存修改", "Unsaved")}</span>
                  )}
                  {form.seed && <span class="seedChip">#{form.seed}</span>}
                </div>
                <div class="actions">
                  <button
                    class="btn"
                    data-variant="ghost"
                    disabled={busy}
                    onClick={duplicate}
                  >
                    {icon(Copy)}
                    {t("复制", "Copy")}
                  </button>
                  <button
                    class="btn"
                    data-variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      setForm(draft(current));
                      setError("");
                    }}
                  >
                    {icon(RotateCcw)}
                    {t("重置", "Reset")}
                  </button>
                  <button
                    class="btn danger"
                    data-variant="ghost"
                    disabled={busy || active || inTask}
                    onClick={() => request("delete")}
                  >
                    {icon(Trash2)}
                    {t("删除", "Delete")}
                  </button>
                  <button
                    class="btn"
                    data-variant="outline"
                    disabled={busy}
                    onClick={cancel}
                  >
                    {t("取消", "Cancel")}
                  </button>
                  <button
                    class="btn primary"
                    form="editor"
                    type="submit"
                    disabled={busy || active || inTask}
                  >
                    {icon(Check)}
                    {t("保存", "Save")}
                  </button>
                </div>
              </div>
              {error && (
                <p role="alert" class="alertBanner">
                  {error}
                </p>
              )}
              {current && (
                <div class={"status " + (active ? "statusActive" : "")}>
                  <div class="statusMain">
                    <strong>
                      <i class={active ? "online" : ""} />
                      {inTask
                        ? t("任务处理中", "Task in progress")
                        : active
                          ? t(
                              "运行中 · 关闭后可保存修改",
                              "Running · Close to save changes",
                            )
                          : t("已关闭", "Stopped")}
                    </strong>
                    <span class="statusChips">
                      <span>{lastUsedTime(current)}</span>
                      <span>
                        {current.proxy
                          ? current.proxy
                          : t("直连网络", "Direct")}
                      </span>
                    </span>
                  </div>
                  <div class="statusActions">
                    <AutomationMenu
                      key={id}
                      t={t}
                      scripts={data.scripts}
                      disabled={busy || dirty || automationPending}
                      onSelect={setAutomationScriptId}
                      onAdd={() => showSection("scripts")}
                    />
                    <button
                      class={"btn " + (active ? "" : "primary")}
                      data-variant={active ? "outline" : undefined}
                      disabled={busy || inTask || (!active && dirty)}
                      onClick={() => request(active ? "close" : "open")}
                    >
                      {icon(active ? Square : Play)}
                      {active ? t("关闭", "Close") : t("打开浏览器", "Launch")}
                    </button>
                  </div>
                </div>
              )}

              <ProfileEditor
                nativeAgent={
                  current &&
                  current.engine === form.engine &&
                  current.device === form.device &&
                  (current.modelId || "") === (form.modelId || "")
                    ? data.nativeAgents[id]
                    : undefined
                }
                key={id}
                form={form}
                t={t}
                patch={patch}
                profiles={data.profiles}
                engines={engines}
                newSeed={newSeed}
                setNotice={setNotice}
                save={(values) => request("save", values)}
              />
              {current && (
                <TaskHistory
                  t={t}
                  tasks={profileTasks}
                  onCancel={cancelQueuedTask}
                />
              )}
            </div>
          )}
        </main>
      </article>
      <AutomationDialog
        profile={current}
        active={active}
        script={data.scripts.find((s) => s.id === automationScriptId)}
        onClose={() => setAutomationScriptId("")}
        setData={setData}
        t={t}
        message={message}
        onPendingChange={setAutomationPending}
      />
      <PreflightDialog
        open={preflightOpen}
        report={preflight}
        checking={preflightChecking}
        lang={lang}
        t={t}
        onClose={() => setPreflightOpen(false)}
        onRecheck={() => runEnvPreflight(false)}
        onOpenEngines={() => showSection("engines")}
        setNotice={setNotice}
      />
      {notice && (
        <div role="status" popover="manual">
          {icon(Check)}
          {notice}
        </div>
      )}
    </div>
  );
}
