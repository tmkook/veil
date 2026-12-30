declare global {
  interface Window {
    __TAURI__: {core: {invoke<T>(command:string, args?:object): Promise<T>}};
  }
}
export const invoke = window.__TAURI__.core.invoke;

// Keep the existing UI response contracts without starting a local HTTP server.
export async function request(path: string, init: RequestInit = {}) {
  const {signal, body} = init;
  signal?.throwIfAborted();
  const data = body instanceof URLSearchParams ? Object.fromEntries(body)
    : typeof body === "string" ? JSON.parse(body) : {};
  const result = await invoke<{status:number; data:unknown}>("request", {
    path, data, method: init.method || "GET",
  });
  signal?.throwIfAborted();
  return Response.json(result.data, {status: result.status});
}
