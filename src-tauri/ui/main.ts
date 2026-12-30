import { invoke, request } from "@/shared/ipc";

document.addEventListener("click", (event) => {
  const link = (event.target as Element).closest<HTMLAnchorElement>("a[target='_blank']");
  if (!link) return;
  event.preventDefault();
  void invoke("open_project", { url: link.href });
});

async function checkSettings() {
  const wait = () => new Promise(resolve => setTimeout(resolve, 100));
  await wait();
  const snapshot = await (await request("/api")).json();
  if (!snapshot.engines.entries.some((e: {ready: boolean}) => e.ready) &&
      snapshot.engines.entries.length && !document.querySelector(".setupNotice button"))
    throw Error("Missing engine download action");
  if (document.querySelector("#preflightDialog")) throw Error("Unexpected startup dialog");
  await invoke("check_tray");
  await wait();
  const dialog = document.querySelector<HTMLDialogElement>("#settings")!;
  if (!dialog.open) throw Error("Settings menu failed");
  const input = dialog.querySelector<HTMLInputElement>("#pref-accelerator")!;
  if (!input || input.closest(".inlineField")?.querySelector("button"))
    throw Error("Accelerator controls");
  const edit = (value: string) => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const saved = async () => (await (await request("/api")).json()).accelerator;
  const expectSaved = async (value: string) => {
    for (let i = 0; i < 25; i++) {
      await wait();
      if (!input.closest("[data-update-blocked]") && await saved() === value) return;
    }
    throw Error("Accelerator save " + value);
  };
  try {
    edit("https://ghproxy.net/");
    await expectSaved("https://ghproxy.net/");
    edit("https://cache.example.invalid/path");
    await expectSaved("https://cache.example.invalid/path/");
    edit("http://invalid.example/");
    await new Promise(resolve => setTimeout(resolve, 900));
    if (input.getAttribute("aria-invalid") !== "true" ||
        await saved() !== "https://cache.example.invalid/path/") throw Error("Accelerator validation");
    edit("https://ghfast.top/");
    edit("");
    await expectSaved("");
  } finally {
    edit(snapshot.accelerator);
    await expectSaved(snapshot.accelerator);
  }
  const tabs = dialog.querySelectorAll<HTMLButtonElement>(".sections button");
  if (tabs.length !== 6) throw Error("Missing settings tabs");
  for (const tab of tabs) {
    tab.click();
    await wait();
    if (!tab.classList.contains("chosen") || !dialog.querySelector(".settingBody")?.textContent)
      throw Error("Settings tab " + tab.textContent);
  }
  dialog.close();
  for (const path of ["/api", "/active", "/remote/settings", "/updates/status"]) {
    if (!(await request(path)).ok) throw Error(path);
  }
  await invoke("login", { command: "status" });
}
try {
  await import("../../src/ui/main");
  if (!document.querySelector("main") || !document.querySelector("#settings"))
    throw Error("Missing application shell");
  if (await invoke<boolean>("smoke_test")) await checkSettings();
  await invoke("ready", {error: null});
} catch (error) {
  document.getElementById("app")!.textContent = String(error);
  await invoke("ready", {error: String(error)});
}
