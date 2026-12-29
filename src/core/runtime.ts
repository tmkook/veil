import { effectiveSettings } from "@/engines/adapters";
import { Sessions } from "./sessions";
import { Engines } from "@/engines/manager";
import { normalizeScriptParams, type ScriptLog } from "@/automation/scripts";
import type { Profiles, Profile } from "./profiles";
import { inspect } from "@/diagnostics/diagnostics";

import { ScriptLibrary } from "@/automation/library";
import { runPlaywright } from "@/automation/runner";

export type TaskStatus =
  "queued" | "running" | "succeeded" | "warning" | "failed" | "cancelled";
export type TaskOp = "open" | "close" | "inspect" | "script.run";
export type CapturePagesOptions = {
  pageIndex?: number;
  screenshot?: boolean;
  type?: "jpeg" | "png";
  quality?: number;
  fullPage?: boolean;
};
export type CapturedPage = {
  index: number;
  url: string;
  title: string;
  mimeType?: "image/jpeg" | "image/png";
  screenshot?: string;
};
// A symbol keeps controller identity out of JSON, including local UI snapshots.
export const ownerKey = Symbol("task owner");
type TaskSource =
  | "local"
  | {
      owner: symbol;
      requestId?: string;
      queueTimeoutMs?: number;
    };
export type TaskRecord = {
  [ownerKey]?: symbol;
  requestId?: string;
  taskId: string;
  profileId: string;
  profileName: string;
  scriptId?: string;
  scriptName?: string;
  op: TaskOp;
  source: "local" | "remote";
  status: TaskStatus;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  logs?: ScriptLog[];
  result?: unknown;
  error?: string;
};

type Job = {
  task: TaskRecord;
  run: () => Promise<void>;
  finish: () => void;
};
type Queue = { pending: Map<string, Job>; running?: TaskOp };
export const queueLimits = {
  queuePerProfile: 32,
  maxProfiles: 128,
  defaultQueueTimeoutMs: 120_000,
  maxQueueTimeoutMs: 600_000,
} as const;
const MAX_TASKS = 100;
export class Runtime {
  private readonly sessions: Sessions;
  private closing = false;
  private readonly tasks = new Map<string, TaskRecord>();
  private readonly queues = new Map<string, Queue>();
  isHeadedOpen(id: string) {
    return this.sessions.isHeadedOpen(id);
  }
  get updateReady() {
    return (
      !this.closing &&
      !this.active.size &&
      !this.queues.size &&
      !this.engines.updateBusy
    );
  }
  reserveUpdate() {
    if (!this.updateReady) return false;
    this.closing = true;
    return true;
  }
  get nativeAgents() {
    return Object.fromEntries(this.sessions.nativeAgents);
  }
  get active() {
    return this.sessions.active;
  }
  isBusy(id: string) {
    return this.queues.has(id);
  }
  state(id: string) {
    if (this.sessions.warming.has(id)) return "warming";
    const q = this.queues.get(id);
    if (!q) return this.active.has(id) ? "open" : "closed";
    if (!q.running) return "queued";
    if (q.running === "open") return "warming";
    return q.running === "close" ? "closing" : "executing";
  }
  profileState(id: string) {
    return {
      state: this.state(id),
      lastUsedAt: this.store.rows.get(id)?.lastUsedAt ?? null,
      queued: this.queues.get(id)?.pending.size ?? 0,
    };
  }
  states() {
    return Object.fromEntries(
      [...this.store.rows.keys()].map((id) => [id, this.profileState(id)]),
    );
  }
  private listeners = new Set<(task: TaskRecord) => void>();
  readonly engines: Engines;
  readonly library: ScriptLibrary;

  constructor(
    readonly store: Profiles,
    readonly headless = false,
    engines?: Engines,
  ) {
    this.library = new ScriptLibrary(store);
    this.engines =
      engines ??
      new Engines(store, {
        isBusy: (engineId) =>
          [...this.active.keys(), ...this.queues.keys()].some(
            (pid) => this.store.rows.get(pid)?.engine === engineId,
          ),
      });
    this.sessions = new Sessions(store, this.engines, headless);
  }
  onTaskUpdate(fn: (task: TaskRecord) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emitTask(task: TaskRecord) {
    const snapshot = { ...task };
    for (const fn of this.listeners) {
      try {
        fn(snapshot);
      } catch {}
    }
  }
  private trimTasks() {
    if (this.tasks.size <= MAX_TASKS) return;
    for (const [id, t] of this.tasks) {
      if (t.status === "queued" || t.status === "running") continue;
      this.tasks.delete(id);
      if (this.tasks.size <= MAX_TASKS) break;
    }
  }
  recentActivity(profileId?: string, owner?: symbol) {
    return this.listTasks(profileId, owner).map(
      ({ result, logs, ...task }) => task,
    );
  }
  listTasks(profileId?: string, owner?: symbol) {
    const all = [...this.tasks.values()];
    return all
      .filter(
        (t) =>
          (!profileId || t.profileId === profileId) &&
          (!owner || t[ownerKey] === owner),
      )
      .slice(-40)
      .reverse();
  }
  getTask(taskId: string) {
    return this.tasks.get(taskId);
  }
  private dequeue(task: TaskRecord, timeout = false) {
    const queue = this.queues.get(task.profileId);
    const job = queue?.pending.get(task.taskId);
    if (!queue || !job) return;
    queue.pending.delete(task.taskId);
    if (!queue.running && !queue.pending.size)
      this.queues.delete(task.profileId);
    task.status = timeout ? "failed" : "cancelled";
    if (timeout) task.error = "queue-timeout";
    task.finishedAt = new Date().toISOString();
    this.emitTask(task);
    job.finish();
  }
  cancelTask(taskId: string) {
    const task = this.tasks.get(taskId);
    if (!task) throw Error("task-missing");
    this.dequeue(task);
    return { ...task };
  }
  private async drain(profileId: string, queue: Queue) {
    if (queue.running || this.queues.get(profileId) !== queue) return;
    for (const [id, job] of queue.pending) {
      queue.pending.delete(id);
      queue.running = job.task.op;
      await job.run();
      queue.running = undefined;
      job.finish();
    }
    this.queues.delete(profileId);
  }
  submitTask(
    profileId: string,
    op: TaskOp,
    payload: Record<string, unknown> = {},
    source: TaskSource = "local",
  ): { task: TaskRecord; done: Promise<TaskRecord> } {
    const p = this.store.rows.get(profileId);
    if (!p) throw Error("profile-missing");
    const queue: Queue = this.queues.get(profileId) ?? { pending: new Map() };
    if (this.closing) throw Error("client-shutting-down");
    if (
      (!this.queues.has(profileId) &&
        this.queues.size >= queueLimits.maxProfiles) ||
      queue.pending.size + Number(!!queue.running) >=
        queueLimits.queuePerProfile
    )
      throw Error("queue-full");
    const task: TaskRecord = {
      taskId: crypto.randomUUID(),
      profileId,
      profileName: p.name,
      ...(op === "script.run" && typeof payload.scriptId === "string"
        ? {
            scriptId: payload.scriptId,
            scriptName: this.library.find(payload.scriptId)?.meta.name,
          }
        : {}),
      op,
      ...(typeof source === "object"
        ? {
            source: "remote" as const,
            [ownerKey]: source.owner,
            requestId: source.requestId,
          }
        : { source }),
      status: "queued",
      createdAt: new Date().toISOString(),
    };
    this.tasks.set(task.taskId, task);
    const { promise: done, resolve } = Promise.withResolvers<TaskRecord>();
    const timer =
      typeof source === "object"
        ? setTimeout(
            () => this.dequeue(task, true),
            source.queueTimeoutMs ?? queueLimits.defaultQueueTimeoutMs,
          )
        : undefined;
    const finish = () => {
      clearTimeout(timer);
      resolve({ ...task });
      this.trimTasks();
    };
    const run = async () => {
      clearTimeout(timer);
      const t0 = performance.now();
      task.status = "running";
      task.startedAt = new Date().toISOString();
      this.emitTask(task);
      try {
        if (op === "open") {
          await this.openProfile(profileId);
          task.result = { id: profileId, open: true };
        } else if (op === "close") {
          await this.active.get(profileId)?.close();
          task.result = { id: profileId, open: false };
        } else if (op === "inspect") {
          const report = await this.inspectProfile(profileId, {
            details: payload.details ? "1" : "",
          });
          task.result = report;
        } else if (op === "script.run") {
          const prefixed = Boolean(payload.__prefixed);
          const exec = await this.executeProfileScript(
            profileId,
            payload,
            prefixed,
          );
          task.logs = exec.script.logs;
          task.result = exec;
          if (exec.script.status === "failed") {
            task.status = "failed";
            task.error = "script-failed";
          } else if (exec.script.status === "warning") task.status = "warning";
        } else {
          throw Error("未知操作");
        }
        if (!task.error && task.status !== "warning") task.status = "succeeded";
      } catch (err) {
        task.status = "failed";
        task.error = err instanceof Error ? err.message : "error";
      } finally {
        task.finishedAt = new Date().toISOString();
        task.durationMs = Math.round(performance.now() - t0);
        this.emitTask(task);
      }
    };
    queue.pending.set(task.taskId, { task, run, finish });
    this.queues.set(profileId, queue);
    queueMicrotask(() => void this.drain(profileId, queue));
    this.emitTask(task);
    return { task: { ...task }, done };
  }
  open(p: Profile, startup = true) {
    return this.sessions.open(p, startup);
  }
  async capturePages(id: string, opts: CapturePagesOptions = {}) {
    if (!this.store.rows.has(id)) throw Error("profile-missing");
    const {
      pageIndex,
      screenshot = true,
      type = "jpeg",
      quality = 80,
      fullPage = false,
    } = opts;
    const ctx = this.active.get(id);
    if (!ctx) {
      if (pageIndex !== undefined) throw Error("page-not-found");
      return { id, open: false, totalPages: 0, pages: [] as CapturedPage[] };
    }
    const live = ctx.pages().filter((page) => !page.isClosed());
    const totalPages = live.length;
    if (pageIndex !== undefined && (pageIndex < 0 || pageIndex >= totalPages))
      throw Error("page-not-found");
    const targets =
      pageIndex !== undefined
        ? [{ index: pageIndex, page: live[pageIndex] }]
        : live.map((page, index) => ({ index, page }));
    const mimeType = type === "png" ? "image/png" : "image/jpeg";
    const pages: CapturedPage[] = [];
    for (const { index, page } of targets) {
      if (page.isClosed()) {
        if (pageIndex !== undefined) throw Error("page-not-found");
        continue;
      }
      const url = page.url();
      const title = await page.title().catch(() => "");
      if (!screenshot) {
        pages.push({ index, url, title });
        continue;
      }
      try {
        const buf = await page.screenshot({
          type,
          ...(type === "jpeg" ? { quality } : {}),
          fullPage,
          animations: "disabled",
          timeout: 10_000,
        });
        pages.push({
          index,
          url,
          title,
          mimeType,
          screenshot: Buffer.from(buf).toString("base64"),
        });
      } catch {
        if (page.isClosed()) {
          if (pageIndex !== undefined) throw Error("page-not-found");
          continue;
        }
        throw Error("screenshot-failed");
      }
    }
    return { id, open: true, totalPages, pages };
  }
  private async openProfile(id: string) {
    const p = this.store.rows.get(id);
    if (!p) throw Error("profile-missing");
    const ctx = await this.open(p);
    await ctx.pages()[0]?.bringToFront();
    return ctx;
  }
  private async executeProfileScript(
    id: string,
    input: Record<string, unknown>,
    prefixedParams: boolean,
  ) {
    const p = this.store.rows.get(id);
    if (!p) throw Error("script-target");
    if (typeof input.scriptId === "string") {
      const script = this.library.get(input.scriptId, String(input.hash));
      if (script.approvedHash !== script.hash)
        throw Error("script-approval-required");
      const params = (input.params ?? {}) as Record<string, unknown>;
      if (typeof params !== "object" || Array.isArray(params))
        throw Error("script-fields");
      const values = normalizeScriptParams(
        script.fields,
        params,
        prefixedParams,
      );
      if (input.headless === true && this.sessions.isHeadedOpen(id))
        throw Error("script-headless-active");
      const record = await runPlaywright(
        script,
        values,
        { id, name: p.name, device: p.device },
        (options) =>
          this.sessions.acquire(
            p,
            {
              headless: input.headless === true || options.headless === true,
              closeAfter: options.closeAfter ?? input.closeAfter === true,
            },
            script.meta.timeoutMs,
          ),
      );
      return { script: record };
    }
    throw Error("script-missing");
  }
  private async inspectProfile(id: string, input: Record<string, string> = {}) {
    const p = this.store.rows.get(id);
    if (!p) throw Error("环境不存在");
    const report = await inspect(await this.open(p), !!input.details);
    const caps = this.engines.capabilitiesFor(p.engine);
    const version = this.engines.versionFor(p.engine);
    const { context: f, page: requested } = effectiveSettings(
      p,
      caps?.fixedAudio ?? null,
      version,
    );
    if (caps?.fixedAudio) requested.audio = String(caps.fixedAudio);
    const expected = {
      ...(input.details && requested
        ? Object.fromEntries(
            Object.entries(requested)
              .filter(([, value]) => value)
              .map(([key, value]) => [
                key,
                ["cores", "audio", "memory"].includes(key)
                  ? Number(value)
                  : value,
              ]),
          )
        : {}),
      viewport: [f.viewport.width, f.viewport.height],
      deviceScaleFactor: f.deviceScaleFactor,
      language: Intl.getCanonicalLocales(f.locale)[0],
      timezone: new Intl.DateTimeFormat(f.locale, {
        timeZone: f.timezoneId,
      }).resolvedOptions().timeZone,
      dark: f.colorScheme === "dark",
      reducedMotion: f.reducedMotion === "reduce",
      touch: f.hasTouch,
      ...(f.screen ? { screen: [f.screen.width, f.screen.height] } : {}),
      contrast: f.contrast === "more",
      forcedColors: f.forcedColors === "active",
      ...(input.details && f.userAgent ? { userAgent: f.userAgent } : {}),
    };
    const observed = {
      ...report.values,
      touch: report.values.touchPoints > 0,
    };
    const differences = Object.entries(expected).flatMap(([key, value]) => {
      const actual = observed[key as keyof typeof expected];
      return JSON.stringify(value) === JSON.stringify(actual)
        ? []
        : [{ key, expected: value, actual }];
    });
    const fontFallback =
      requested?.font && report.renderedFonts?.length
        ? !report.renderedFonts.some(
            (name) => name.toLowerCase() === requested.font.toLowerCase(),
          )
        : null;
    return {
      profile: p.name,
      engine: p.engine,
      capabilities: caps,
      serviceWorkers: f.serviceWorkers,
      expected,
      differences,
      fontFallback,
      ...report,
    };
  }
  async runScript(
    id: string,
    input: Record<string, unknown>,
    prefixedParams = true,
    source: TaskSource = "local",
  ) {
    const p = this.store.rows.get(id);
    if (!p) throw Error("script-target");
    const { done } = this.submitTask(
      id,
      "script.run",
      { ...input, __prefixed: prefixedParams },
      source,
    );
    const finished = await done;
    if (!finished.result) {
      throw Error(finished.error || "script-error");
    }
    return finished.result as Awaited<
      ReturnType<Runtime["executeProfileScript"]>
    >;
  }
  async run(
    id: string,
    action: string,
    input: Record<string, string> = {},
    source: TaskSource = "local",
  ) {
    const p = this.store.rows.get(id);
    if (!p) throw Error("环境不存在或正在执行任务");
    if (!["open", "close", "inspect"].includes(action)) throw Error("未知操作");
    const { done } = this.submitTask(
      id,
      action as "open" | "close" | "inspect",
      input,
      source,
    );
    const finished = await done;
    if (finished.status !== "succeeded")
      throw Error(finished.error || "操作失败");
    if (action === "open" || action === "close") return undefined;
    return finished.result as Awaited<ReturnType<Runtime["inspectProfile"]>>;
  }
  async closeAll() {
    await this.engines.closeTrials();
    return this.sessions.closeAll();
  }
  async shutdown() {
    this.closing = true;
    for (const task of this.tasks.values())
      if (task.status === "queued") this.dequeue(task);
    await this.engines.closeTrials();
    await this.sessions.shutdown();
  }
}
