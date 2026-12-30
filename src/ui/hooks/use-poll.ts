import { request as fetch } from "@/shared/ipc";
import { useLayoutEffect, useRef } from "hono/jsx/dom";

const ACTIVE_POLL_MS = 1200;
const HIDDEN_POLL_MS = 15000;
const POLL_TIMEOUT_MS = 8000;

// Keep one request in flight per resource, even when a response is slow.
export function usePoll<T>(
  url: string | null,
  receive: (data: T) => void,
  unavailable?: () => void,
) {
  const callbacks = useRef({ receive, unavailable });
  callbacks.current = { receive, unavailable };
  // Cancel synchronously when switching panels, before a late response can render.
  useLayoutEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    const { signal } = controller;
    let last = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;
    async function update() {
      if (signal.aborted || inFlight) return;
      inFlight = true;
      clearTimeout(timer);
      try {
        const response = await fetch(url!, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(POLL_TIMEOUT_MS)]),
        });
        if (!response.ok) throw Error();
        const text = await response.text();
        if (!signal.aborted && last !== text) {
          callbacks.current.receive(JSON.parse(text));
          last = text;
        }
      } catch {
        last = "";
        if (!signal.aborted) callbacks.current.unavailable?.();
      } finally {
        inFlight = false;
        if (!signal.aborted) {
          const delay =
            document.visibilityState === "hidden"
              ? HIDDEN_POLL_MS
              : ACTIVE_POLL_MS;
          timer = setTimeout(update, delay);
        }
      }
    }
    const onVisibility = () => {
      if (!signal.aborted && document.visibilityState === "visible") {
        void update();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    void update();
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      controller.abort();
      clearTimeout(timer);
    };
  }, [url]);
}
