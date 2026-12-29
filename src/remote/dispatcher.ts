import { catalog, deviceCategories, modelLabel } from "@/devices/catalog";
import { template } from "@/devices/templates";
import type { Profile } from "@/core/profiles";
import { normalizeScriptParams } from "@/automation/scripts";
import { queueLimits, ownerKey, type Runtime } from "@/core/runtime";
import {
  REMOTE_CAPABILITIES,
  type Command,
  fail,
  taskView,
  maxWaitMs,
} from "./protocol";
const templates = deviceCategories.flatMap(({ models }) =>
  models
    .filter((m) => !m.example)
    .map((m) => ({ id: m.id, device: m.device, name: modelLabel(m) })),
);
const profileFields = {
  "profile.create": [
    "templateId",
    "name",
    "tag",
    "note",
    "entry",
    "proxy",
    "blockImages",
    "engine",
    "seed",
  ],
  "profile.update": ["profileId", "name", "tag"],
  "profile.remove": ["profileId"],
  "profile.pages": [
    "profileId",
    "pageIndex",
    "screenshot",
    "type",
    "quality",
    "fullPage",
  ],
};
function validateProfileFields(cmd: Command, op: keyof typeof profileFields) {
  const allowed = ["op", "requestId", ...profileFields[op]];
  if (Object.keys(cmd).some((key) => !allowed.includes(key)))
    fail("invalid_request");
  if (
    cmd.name !== undefined &&
    (!cmd.name.trim() || cmd.name.trim().length > 64)
  )
    fail("invalid_request");
  if (
    op === "profile.create" &&
    ([cmd.note, cmd.entry, cmd.proxy, cmd.engine].some(
      (value) => value !== undefined && typeof value !== "string",
    ) ||
      (cmd.note?.trim().length ?? 0) > 160 ||
      (cmd.blockImages !== undefined && typeof cmd.blockImages !== "boolean") ||
      (cmd.seed !== undefined && !Number.isInteger(cmd.seed)))
  )
    fail("invalid_request");
  if (cmd.tag !== undefined && cmd.tag.trim().length > 64)
    fail("invalid_request");
}
const directOwner = Symbol("direct");
export function dispatch(
  runtime: Runtime,
  cmd: Command,
  owner = directOwner,
): unknown {
  if (
    typeof cmd.op !== "string" ||
    !cmd.op ||
    [
      cmd.profileId,
      cmd.name,
      cmd.templateId,
      cmd.scriptId,
      cmd.taskId,
      cmd.taskOp,
      cmd.hash,
      cmd.tag,
    ].some((x) => x !== undefined && typeof x !== "string") ||
    (cmd.queueTimeoutMs !== undefined &&
      (!Number.isInteger(cmd.queueTimeoutMs) ||
        cmd.queueTimeoutMs < 1 ||
        cmd.queueTimeoutMs > queueLimits.maxQueueTimeoutMs))
  )
    fail("invalid_request");
  if (
    cmd.waitMs !== undefined &&
    (cmd.op !== "task.get" ||
      !Number.isInteger(cmd.waitMs) ||
      cmd.waitMs < 0 ||
      cmd.waitMs > maxWaitMs)
  )
    fail("invalid_request");
  const source = {
    owner,
    requestId: cmd.requestId,
    queueTimeoutMs: cmd.queueTimeoutMs,
  };
  const id = cmd.profileId ?? "";
  function summary({ id, name, tag, device, modelId }: Profile) {
    return {
      id,
      name,
      tag,
      device,
      modelId,
      ...runtime.profileState(id),
      open: runtime.active.has(id),
    };
  }
  switch (cmd.op) {
    case "hello":
      return {
        protocolVersion: "1.4",
        capabilities: REMOTE_CAPABILITIES,
      };
    case "template.list":
      if (cmd.device === undefined) return templates;
      if (typeof cmd.device !== "string" || !Object.hasOwn(catalog, cmd.device))
        fail("invalid_request");
      return templates.filter((item) => item.device === cmd.device);
    case "tag.list":
      return [
        ...new Set(
          [...runtime.store.rows.values()].map((p) => p.tag).filter(Boolean),
        ),
      ].sort();
    case "profile.get":
      return summary(runtime.store.rows.get(id) ?? fail("profile_not_found"));
    case "profile.pages": {
      validateProfileFields(cmd, cmd.op);
      if (
        !id ||
        (cmd.pageIndex !== undefined &&
          (!Number.isInteger(cmd.pageIndex) || cmd.pageIndex < 0)) ||
        [cmd.screenshot, cmd.fullPage].some(
          (v) => v !== undefined && typeof v !== "boolean",
        ) ||
        (cmd.type !== undefined && cmd.type !== "jpeg" && cmd.type !== "png") ||
        (cmd.quality !== undefined &&
          (cmd.type === "png" ||
            !Number.isInteger(cmd.quality) ||
            cmd.quality < 1 ||
            cmd.quality > 100))
      )
        fail("invalid_request");
      if (!runtime.store.rows.has(id)) fail("profile_not_found");
      return runtime.capturePages(id, {
        pageIndex: cmd.pageIndex,
        screenshot: cmd.screenshot,
        type: cmd.type,
        quality: cmd.quality,
        fullPage: cmd.fullPage,
      });
    }
    case "profile.list":
      return [...runtime.store.rows.values()]
        .filter((p) => cmd.tag === undefined || p.tag === cmd.tag)
        .map(summary);
    case "profile.create": {
      validateProfileFields(cmd, cmd.op);
      if (!cmd.templateId) fail("invalid_request");
      const preset =
        templates.find((m) => m.id === cmd.templateId) ??
        fail("template_not_found");
      const { entries, preferred } = runtime.engines.list();
      const engine = cmd.engine ?? preferred;
      if (cmd.engine !== undefined && !entries.some((e) => e.id === engine))
        fail("invalid_request");
      if (!engine) fail("engine_missing");
      try {
        const profile = runtime.store.add({
          ...template(preset.device, preset.id),
          engine,
          name: cmd.name?.trim() ?? preset.name,
          tag: cmd.tag?.trim() ?? "",
          note: cmd.note ?? "",
          entry: cmd.entry ?? "",
          proxy: cmd.proxy ?? "",
          blockImages: cmd.blockImages ? "1" : "",
          seed: cmd.seed?.toString() ?? "",
        });
        return summary(profile);
      } catch (error) {
        if (
          error instanceof Error &&
          /^(entry-\d+|proxy-invalid|seed-invalid|seed-used)$/.test(
            error.message,
          )
        )
          fail("invalid_request");
        throw error;
      }
    }
    case "profile.update":
    case "profile.remove": {
      validateProfileFields(cmd, cmd.op);
      if (
        !id ||
        (cmd.op === "profile.update" &&
          cmd.name === undefined &&
          cmd.tag === undefined)
      )
        fail("invalid_request");
      if (!runtime.store.rows.has(id)) fail("profile_not_found");
      if (runtime.state(id) !== "closed") fail("profile_busy");
      if (cmd.op === "profile.remove") {
        runtime.store.remove(id);
        return { id, removed: true };
      }
      return summary(
        runtime.store.updateLabels(id, cmd.name?.trim(), cmd.tag?.trim()),
      );
    }
    case "script.list":
      return runtime.library
        .list()
        .map(({ id, meta, hash, approved }) => ({ id, meta, hash, approved }));
    case "script.schema":
      return (
        runtime.library.list().find((s) => s.id === cmd.scriptId) ??
        fail("script_not_found")
      );
    case "task.list":
      return runtime.recentActivity(id, owner).map(taskView);
    case "task.get":
    case "task.cancel": {
      const task = runtime.getTask(cmd.taskId ?? "");
      if (!task || task[ownerKey] !== owner) return fail("task_not_found");
      if (cmd.op === "task.get") {
        if (!cmd.waitMs || !["queued", "running"].includes(task.status))
          return taskView(task);
        return new Promise((resolve) => {
          const finish = () => {
            unsubscribe();
            clearTimeout(timer);
            resolve(taskView(task));
          };
          const unsubscribe = runtime.onTaskUpdate((next) => {
            if (
              next.taskId === task.taskId &&
              !["queued", "running"].includes(next.status)
            )
              finish();
          });
          const timer = setTimeout(finish, cmd.waitMs);
        });
      }
      if (task.status !== "queued" && task.status !== "cancelled")
        fail("task_not_cancellable");
      return taskView(runtime.cancelTask(task.taskId));
    }
  }
  const op = cmd.op === "task.submit" ? cmd.taskOp : cmd.op;
  if (!op || !["profile.open", "profile.close", "script.run"].includes(op))
    fail("unsupported_op");
  if (!id) fail("invalid_request");
  if (!runtime.store.rows.has(id)) fail("profile_not_found");
  if (op === "profile.open" || op === "profile.close") {
    const action = op.endsWith("open") ? "open" : "close";
    if (cmd.op === "task.submit")
      return taskView(runtime.submitTask(id, action, {}, source).task);
    return runtime
      .run(id, action, {}, source)
      .then(() => ({ id, open: action === "open" }));
  }
  const script =
    runtime.library.find(cmd.scriptId ?? "") ?? fail("script_not_found");
  if (script.approvedHash !== script.hash) fail("script_approval_required");
  if (script.hash !== cmd.hash) fail("script_hash_mismatch");
  if (
    [cmd.headless, cmd.closeAfter].some(
      (v) => v !== undefined && typeof v !== "boolean",
    )
  )
    fail("invalid_request");
  const params = cmd.params ?? {};
  if (
    cmd.params === null ||
    typeof params !== "object" ||
    Array.isArray(params) ||
    Object.keys(params).some((k) => !Object.hasOwn(script.fields, k))
  )
    fail("script_fields");
  try {
    normalizeScriptParams(script.fields, params, false);
  } catch {
    fail("script_fields");
  }
  if (cmd.headless && runtime.isHeadedOpen(id)) fail("script_headless_active");
  const payload = {
    scriptId: script.id,
    hash: script.hash,
    params,
    headless: cmd.headless,
    closeAfter: cmd.closeAfter,
  };
  if (cmd.op === "task.submit")
    return taskView(runtime.submitTask(id, "script.run", payload, source).task);
  return runtime.runScript(id, payload, false, source);
}
