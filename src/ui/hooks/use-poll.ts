import { useLayoutEffect, useRef } from "hono/jsx/dom";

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
    let timer: ReturnType<typeof setTimeout>;
    async function update() {
      try {
        const response = await fetch(url!, { signal });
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
        if (!signal.aborted) timer = setTimeout(update, 1200);
      }
    }
    update();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [url]);
}
