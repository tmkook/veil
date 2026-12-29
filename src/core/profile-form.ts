import type { Runtime } from "./runtime";

// Apply desktop editor defaults before Profiles validates and persists the form.
export function prepareProfileForm(
  runtime: Runtime,
  id: string,
  data: Record<string, string>,
) {
  const { store } = runtime;
  data.engine ||= store.rows.get(id)?.engine || runtime.engines.preferred;
  const entry = runtime.engines
    .list()
    .entries.find((e) => e.id === data.engine);
  if (!entry && (id === "create" || store.rows.get(id)?.engine !== data.engine))
    throw Error("engine-missing");
  // Allow a new workspace to save drafts before its first download.
  if (entry?.capabilities.fixedAudio) data.audio = "";
  const kind = entry ? "chromium" : runtime.engines.resolve(data.engine).kind;
  if (kind === "firefox" && data.mobile === "1")
    throw Error("engine-incompatible");
}
