import { request as fetch } from "@/shared/ipc";
import type { Snapshot } from "@/shared/contracts";
import type { Draft } from "./types";
export async function loadSnapshot(): Promise<Snapshot> {
  return (await fetch("/api")).json();
}
export function postJson(path: string, body: object) {
  return fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
export function cancelTask(taskId: string) {
  return postJson("/tasks/cancel", { taskId });
}
export function submitProfile(id: string, action: string, fields: Draft) {
  return fetch("/" + id, {
    method: "POST",
    body: new URLSearchParams({ ...fields, action }),
  });
}
