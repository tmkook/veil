import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseScript, type LocalScript } from "./scripts";

export type SavedScript = LocalScript & { id: string; approvedHash?: string };
export class ScriptLibrary {
  readonly rows = new Map<string, SavedScript>();
  private file: string;
  constructor(store: { readonly root: string }) {
    this.file = join(store.root, "scripts.json");
    if (existsSync(this.file)) {
      const saved: SavedScript[] = JSON.parse(readFileSync(this.file, "utf8"));
      for (const s of saved) {
        const fresh = parseScript(s.source, s.code);
        if (fresh.hash !== s.hash) throw Error("script-changed");
        this.validate(fresh);
        if (fresh.meta.uuid !== s.id) throw Error("script-metadata");
        this.rows.set(s.id, {
          ...fresh,
          id: s.id,
          approvedHash: s.approvedHash,
        });
      }
    }
  }
  private validate(s: LocalScript, replace?: string) {
    if (replace && replace !== s.meta.uuid) throw Error("script-metadata");
    const key = (v: string) => v.normalize("NFKC").trim().toLowerCase();
    for (const item of this.rows.values()) {
      if (
        item.id !== replace &&
        (item.id === s.meta.uuid || key(item.meta.name) === key(s.meta.name))
      )
        throw Error("script-duplicate");
    }
  }
  private commit(next: Map<string, SavedScript>) {
    writeFileSync(this.file + ".tmp", JSON.stringify([...next.values()]), {
      mode: 0o600,
    });
    renameSync(this.file + ".tmp", this.file);
    this.rows.clear();
    for (const [k, v] of next) this.rows.set(k, v);
  }
  save(source: string, code: string, replace?: string) {
    if (
      typeof source !== "string" ||
      typeof code !== "string" ||
      source.length > 4096
    )
      throw Error("script-source");
    const s = parseScript(source, code);
    this.validate(s, replace);
    if (replace && !this.rows.has(replace)) throw Error("script-missing");
    const item = { ...s, id: s.meta.uuid, approvedHash: s.hash };
    this.commit(new Map(this.rows).set(item.id, item));
    return item;
  }
  remove(id: string) {
    const next = new Map(this.rows);
    if (!next.delete(id)) throw Error("script-missing");
    this.commit(next);
  }
  find(id: string) {
    return this.rows.get(id);
  }
  get(id: string, hash?: string) {
    const s = this.find(id);
    if (!s) throw Error("script-missing");
    if (hash !== undefined && hash !== s.hash) throw Error("script-changed");
    return s;
  }
  list() {
    return [...this.rows.values()].map(
      ({ id, meta, schema, fields, hash, approvedHash }) => ({
        approved: approvedHash === hash,
        id,
        meta,
        schema,
        fields,
        hash,
      }),
    );
  }
}
