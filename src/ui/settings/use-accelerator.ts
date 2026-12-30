import { useLayoutEffect, useRef, useState } from "hono/jsx/dom";
import { downloadAccelerators, parseAccelerator } from "@/shared/downloads";
import { postJson } from "../api";

// Serialize writes even when the user leaves and reopens the settings panel.
let writes = Promise.resolve();
let revision = 0;
export function useAccelerator(saved: string, onSave: (value: string) => void) {
  const [draft, setDraft] = useState<string | null>(null);
  const [failed, setFailed] = useState<"invalid" | "storage" | null>(null);
  const [pending, setPending] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const queued = useRef<string | null>(null);

  function flush() {
    clearTimeout(timer.current);
    const raw = queued.current;
    if (raw === null) return;
    queued.current = null;
    let value: string;
    try {
      value = parseAccelerator(raw);
    } catch {
      setFailed("invalid");
      setPending(false);
      return;
    }
    const id = ++revision;
    writes = writes.then(async () => {
      try {
        const response = await postJson("/settings/download-accelerator", { accelerator: value });
        const result = await response.json();
        if (!response.ok) throw Error(result.error);
        onSave(result.accelerator);
      } catch {
        if (id === revision && queued.current === null) setFailed("storage");
      } finally {
        if (id === revision && queued.current === null) setPending(false);
      }
    });
  }
  function change(raw: string) {
    setDraft(raw);
    setFailed(null);
    setPending(true);
    queued.current = raw;
    clearTimeout(timer.current);
    if (!raw.trim() || downloadAccelerators.some(item => item === raw)) flush();
    else timer.current = setTimeout(flush, 600);
  }
  useLayoutEffect(() => () => flush(), []);
  return { value: draft ?? saved, change, flush, pending, failed };
}
