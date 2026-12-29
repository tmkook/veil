/** @jsxImportSource hono/jsx/dom */
import { postJson } from "../api";
import { textInput } from "../components/text-input";
import type { Translate } from "../types";
import type { Snapshot } from "@/shared/contracts";
import { useState } from "hono/jsx/dom";
import type { LocalScript } from "@/automation/scripts";

export type ScriptItem = Snapshot["scripts"][number];

export function scriptTitle(s: ScriptItem, _t?: Translate) {
  return s.meta.name;
}

export function scriptDesc(s: ScriptItem, _t?: Translate) {
  return s.meta.description;
}

export function useScriptLibrary(
  data: Snapshot,
  setData: (fn: (prev: Snapshot) => Snapshot) => void,
  t: Translate,
  message: (code: string) => string,
  visible: boolean,
) {
  const [source, setSource] = useState("");
  const [pickedFile, setPickedFile] = useState<File | null>(null);
  const [editingId, setEditingId] = useState("");
  const [review, setReview] = useState<LocalScript | null>(null);
  const [scriptError, setScriptError] = useState("");
  const [pendingScript, setPendingScript] = useState(false);

  function cancelEdit() {
    setEditingId("");
    setReview(null);
    setScriptError("");
  }

  async function addScript() {
    if (pendingScript || (!pickedFile && !source.trim())) return;
    setPendingScript(true);
    setScriptError("");
    try {
      if (pickedFile && pickedFile.size > 512 * 1024)
        throw Error(message("script-size"));
      const importRes = await postJson("/import-script", {
        source: pickedFile ? "file:" + pickedFile.name : source.trim(),
        code: pickedFile ? await pickedFile.text() : undefined,
      });
      const loaded = await importRes.json();
      if (!importRes.ok) throw Error(message(loaded.error));
      setEditingId("");
      setReview(loaded);
    } catch (e) {
      setScriptError(e instanceof Error ? e.message : message(""));
    } finally {
      setPendingScript(false);
    }
  }

  async function readScript(target: ScriptItem) {
    if (pendingScript) return;
    setPendingScript(true);
    setScriptError("");
    try {
      const r = await postJson("/scripts", {
        action: "read",
        id: target.id,
        hash: target.hash,
      });
      const result = await r.json();
      if (!r.ok) throw Error(message(result.error));
      setEditingId(target.id);
      setReview(result);
    } catch (e) {
      setScriptError(e instanceof Error ? e.message : message(""));
    } finally {
      setPendingScript(false);
    }
  }

  async function saveEdit() {
    if (pendingScript || !review) return;
    const target = data.scripts.find((x) => x.id === editingId);
    if (
      !confirm(
        t(
          "脚本将以本机用户权限执行，可读写文件、启动进程，并可由远程控制端调用。确认已审核并信任这份代码？",
          "Scripts can read and write files and launch processes as you. Connected controllers can run them. Have you reviewed and trusted this code?",
        ),
      )
    )
      return;
    setPendingScript(true);
    setScriptError("");
    try {
      const r = await postJson("/scripts", {
        action: "save",
        approveNative: true,
        id: editingId || undefined,
        hash: target?.hash,
        source: review.source,
        code: review.code,
      });
      const result = await r.json();
      if (!r.ok) throw Error(message(result.error));
      setData((old) => ({ ...old, scripts: result.scripts }));
      setSource("");
      setPickedFile(null);
      cancelEdit();
    } catch (e) {
      setScriptError(e instanceof Error ? e.message : message(""));
    } finally {
      setPendingScript(false);
    }
  }

  async function removeScript(target: ScriptItem) {
    if (pendingScript) return;
    if (
      !confirm(
        t("从全局脚本库删除此脚本？", "Delete this script from the library?"),
      )
    )
      return;
    setPendingScript(true);
    setScriptError("");
    try {
      const r = await postJson("/scripts", {
        action: "remove",
        id: target.id,
        hash: target.hash,
      });
      const result = await r.json();
      if (!r.ok) throw Error(message(result.error));
      setData((old) => ({ ...old, scripts: result.scripts }));
      if (editingId === target.id) cancelEdit();
    } catch (e) {
      setScriptError(e instanceof Error ? e.message : message(""));
    } finally {
      setPendingScript(false);
    }
  }

  const editor = review && (
    <div class="scriptEditBox">
      <textarea
        {...textInput}
        class="textarea"
        rows={9}
        value={review.code}
        onInput={(e) =>
          setReview({
            ...review,
            code: (e.currentTarget as HTMLTextAreaElement).value,
          })
        }
      />
      <div class="keyActions">
        <button
          type="button"
          class="btn"
          data-variant="outline"
          disabled={pendingScript}
          onClick={cancelEdit}
        >
          {t("取消", "Cancel")}
        </button>
        <button
          type="button"
          class="btn primary"
          disabled={pendingScript}
          onClick={() => void saveEdit()}
        >
          {t("保存脚本", "Save script")}
        </button>
      </div>
    </div>
  );

  return {
    pending: pendingScript,
    editing: Boolean(review),
    panel: visible ? (
      <div class="globalScripts">
        <form
          class="scriptAddBar"
          onSubmit={(e) => {
            e.preventDefault();
            void addScript();
          }}
        >
          <input
            {...textInput}
            type="text"
            name="scriptSource"
            class="input"
            value={source}
            disabled={pendingScript}
            placeholder={t(
              "浏览本地文件或输入 URL 远程文件",
              "Browse local file or enter remote URL",
            )}
            onInput={(e) => {
              setSource((e.currentTarget as HTMLInputElement).value);
              setPickedFile(null);
              setScriptError("");
            }}
          />
          <input
            id="uploadGlobal"
            type="file"
            accept=".js"
            hidden
            disabled={pendingScript}
            onChange={(e) => {
              const el = e.currentTarget as HTMLInputElement;
              const file = el.files?.[0];
              if (file) {
                setPickedFile(file);
                setSource(file.name);
                setScriptError("");
              }
              el.value = "";
            }}
          />
          <button
            type="button"
            class="btn"
            data-variant="outline"
            disabled={pendingScript}
            onClick={() => document.getElementById("uploadGlobal")?.click()}
          >
            {t("浏览", "Browse")}
          </button>
          <button
            type="submit"
            class="btn primary"
            disabled={pendingScript || (!pickedFile && !source.trim())}
          >
            {t("添加", "Add")}
          </button>
        </form>
        {!editingId && editor}
        {scriptError && <p role="alert">{scriptError}</p>}
        <div class="scriptList">
          {!data.scripts.length ? (
            <p>
              {t(
                "添加一次脚本，即可在任意已创建的窗口中运行。",
                "Add a script to run it in any saved profile.",
              )}
            </p>
          ) : (
            data.scripts.map((s) => {
              const desc = scriptDesc(s, t);
              const isEditing = editingId === s.id && review;
              return (
                <div key={s.id} class="engineCard">
                  <div class="scriptRow">
                    <div class="scriptInfo">
                      <strong class="scriptName">{scriptTitle(s, t)}</strong>
                      {!s.approved && (
                        <p>
                          {t(
                            "请编辑并重新保存以授权本机执行。",
                            "Review and save again to allow native execution.",
                          )}
                        </p>
                      )}
                      {desc && <p class="scriptDesc">{desc}</p>}
                      <small class="scriptMeta">
                        {s.meta.author} {s.meta.version} {s.meta.uuid}
                      </small>
                    </div>
                    <div class="scriptActions">
                      <button
                        type="button"
                        class="btn"
                        data-variant="ghost"
                        disabled={pendingScript}
                        onClick={() =>
                          isEditing ? cancelEdit() : void readScript(s)
                        }
                      >
                        {isEditing ? t("取消", "Cancel") : t("编辑", "Edit")}
                      </button>
                      <button
                        type="button"
                        class="btn danger"
                        data-variant="ghost"
                        disabled={pendingScript}
                        onClick={() => void removeScript(s)}
                      >
                        {t("删除", "Delete")}
                      </button>
                    </div>
                  </div>
                  {isEditing && editor}
                </div>
              );
            })
          )}
        </div>
      </div>
    ) : null,
  };
}
