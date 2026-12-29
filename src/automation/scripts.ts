import {
  githubDownloadUrl,
  type DownloadAccelerator,
} from "@/shared/downloads";
import { isAbsolute } from "node:path";

export const limit = 512 * 1024;
export const maxResultBytes = 256 * 1024;

export type FieldType = "string" | "number" | "integer" | "boolean";
export type FieldFormat = "date" | "url" | "email" | "textarea";

export type Field = {
  title: string;
  type: FieldType;
  default?: string | number | boolean;
  required?: boolean;
  enum?: string[];
  format?: FieldFormat;
  description?: string;
  placeholder?: string;
  min?: number;
  max?: number;
  maxLength?: number;
  pattern?: string;
};

export type ScriptMeta = {
  name: string;
  version: string;
  description: string;
  timeoutMs: number;
  uuid: string;
  author: string;
};

export type ScriptLog = {
  level: "info" | "warn";
  elapsedMs: number;
  message: string;
};

function parseFieldMap(raw: unknown): Record<string, Field> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw Error();
  const obj = raw as Record<string, unknown>;
  // Support both direct field map `{"prefix": {...}}` and JSON Schema `{"type":"object","properties":{...},"required":[...]}`
  const isJsonSchema =
    obj.type === "object" &&
    obj.properties &&
    typeof obj.properties === "object" &&
    !Array.isArray(obj.properties);
  const props = (isJsonSchema ? obj.properties : obj) as Record<
    string,
    unknown
  >;
  const reqSet = new Set<string>(
    isJsonSchema && Array.isArray(obj.required)
      ? obj.required.filter((x): x is string => typeof x === "string")
      : [],
  );

  const fields: Record<string, Field> = {};
  for (const [key, entry] of Object.entries(props)) {
    if (
      !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(key) ||
      Object.hasOwn(Object.prototype, key) ||
      !entry ||
      typeof entry !== "object" ||
      Array.isArray(entry)
    )
      throw Error();

    const f = entry as Record<string, unknown>;
    const type = f.type as FieldType;
    if (
      !["string", "number", "integer", "boolean"].includes(type) ||
      typeof f.title !== "string" ||
      !f.title.trim()
    )
      throw Error();

    const expectedJsType = type === "integer" ? "number" : type;
    if (f.default !== undefined && typeof f.default !== expectedJsType)
      throw Error();
    if (
      type === "integer" &&
      f.default !== undefined &&
      !Number.isInteger(f.default)
    )
      throw Error();

    let enumValues: string[] | undefined;
    if (f.enum !== undefined) {
      if (
        type !== "string" ||
        !Array.isArray(f.enum) ||
        !f.enum.length ||
        !f.enum.every((v) => typeof v === "string" && v.length > 0)
      )
        throw Error();
      enumValues = f.enum as string[];
      if (f.default !== undefined && !enumValues.includes(String(f.default)))
        throw Error();
    }

    let format: FieldFormat | undefined;
    if (f.format !== undefined) {
      if (
        type !== "string" ||
        !["date", "url", "email", "textarea"].includes(String(f.format))
      )
        throw Error();
      format = f.format as FieldFormat;
    }

    const min =
      typeof f.min === "number"
        ? f.min
        : typeof f.minimum === "number"
          ? f.minimum
          : undefined;
    const max =
      typeof f.max === "number"
        ? f.max
        : typeof f.maximum === "number"
          ? f.maximum
          : undefined;
    if (min !== undefined && !Number.isFinite(min)) throw Error();
    if (max !== undefined && !Number.isFinite(max)) throw Error();
    if (min !== undefined && max !== undefined && min > max) throw Error();

    const maxLength =
      typeof f.maxLength === "number" &&
      Number.isInteger(f.maxLength) &&
      f.maxLength > 0
        ? f.maxLength
        : undefined;

    const pattern = typeof f.pattern === "string" ? f.pattern : undefined;
    if (pattern) new RegExp(pattern);

    fields[key] = {
      title: f.title.trim(),
      type,
      ...(f.default !== undefined
        ? { default: f.default as string | number | boolean }
        : {}),
      ...(reqSet.has(key) || f.required === true ? { required: true } : {}),
      ...(enumValues ? { enum: enumValues } : {}),
      ...(format ? { format } : {}),
      ...(typeof f.description === "string"
        ? { description: f.description.trim().slice(0, 160) }
        : {}),
      ...(typeof f.placeholder === "string"
        ? { placeholder: f.placeholder.slice(0, 120) }
        : {}),
      ...(min !== undefined ? { min } : {}),
      ...(max !== undefined ? { max } : {}),
      ...(maxLength !== undefined ? { maxLength } : {}),
      ...(pattern ? { pattern } : {}),
    };
  }
  return fields;
}

export function toJsonSchema(meta: ScriptMeta, fields: Record<string, Field>) {
  const properties: Record<string, Record<string, unknown>> = {};
  const required: string[] = [];
  for (const [key, f] of Object.entries(fields)) {
    const prop: Record<string, unknown> = {
      type: f.type,
      title: f.title,
    };
    if (f.default !== undefined) prop.default = f.default;
    if (f.enum) prop.enum = f.enum;
    if (f.format) prop.format = f.format;
    if (f.description) prop.description = f.description;
    if (f.min !== undefined) prop.minimum = f.min;
    if (f.max !== undefined) prop.maximum = f.max;
    if (f.maxLength !== undefined) prop.maxLength = f.maxLength;
    if (f.pattern) prop.pattern = f.pattern;
    properties[key] = prop;
    if (f.required || f.type === "number" || f.type === "integer") {
      required.push(key);
    }
  }
  return {
    type: "object" as const,
    title: meta.name || "自动脚本",
    ...(meta.description ? { description: meta.description } : {}),
    additionalProperties: false,
    properties,
    required,
  };
}

function parseMeta(code: string): ScriptMeta {
  const headerLines: string[] = [];
  for (const line of code.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("//")) headerLines.push(trimmed);
    else break;
  }
  const directive = (tag: string) => {
    const hit = headerLines
      .map((l) => l.match(new RegExp(`^\\/\\/\\s*@${tag}\\s+(.+)$`)))
      .find(Boolean);
    return hit?.[1]?.trim() || "";
  };
  const names = headerLines
    .map((line) => line.match(/^\/\/\s*@(\S+)/)?.[1])
    .filter(Boolean);
  if (
    names.length !== new Set(names).size ||
    (names.includes("schema") && names.includes("inputs"))
  )
    throw Error("script-metadata");
  const rawTimeout = directive("timeout");
  let timeoutMs = 30_000;
  if (rawTimeout) {
    const parsed = Number(rawTimeout);
    if (!Number.isInteger(parsed) || parsed < 1000 || parsed > 120_000)
      throw Error("script-fields");
    timeoutMs = parsed;
  }
  const uuid = directive("uuid"),
    name = directive("name"),
    version = directive("version"),
    author = directive("author");
  if (
    !/^[a-z0-9][a-z0-9_-]{2,63}$/.test(uuid) ||
    !name ||
    name.length > 64 ||
    !author ||
    author.length > 80 ||
    !/^\d+\.\d+\.\d+$/.test(version)
  )
    throw Error("script-metadata");
  return {
    uuid,
    name,
    version,
    author,
    timeoutMs,
    description: directive("description").slice(0, 200),
  };
}
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
export function compileScript(code: string) {
  return new AsyncFunction(
    "launch",
    "params",
    "profile",
    "log",
    "warn",
    "playwright",
    code,
  );
}
export function parseScript(source: string, code: string) {
  if (!source || !code?.trim() || Buffer.byteLength(code) > limit)
    throw Error("script-size");
  // Compile only. The shell never runs the imported code.
  try {
    compileScript(code);
  } catch {
    throw Error("script-syntax");
  }
  const meta = parseMeta(code);
  let fields: Record<string, Field> = {};
  try {
    const inputsLine = code.match(
      /^\s*\/\/\s*@(?:inputs|schema)\s+([^\r\n]+)/m,
    )?.[1];
    if (inputsLine) {
      fields = parseFieldMap(JSON.parse(inputsLine));
    }
  } catch {
    throw Error("script-fields");
  }

  return {
    source,
    code,
    meta,
    fields,
    schema: toJsonSchema(meta, fields),
    hash: new Bun.CryptoHasher("sha256").update(code).digest("hex"),
  };
}
export type LocalScript = ReturnType<typeof parseScript>;

export async function importScript(
  source: string,
  uploaded?: string,
  accelerator: DownloadAccelerator = "",
) {
  if (source.startsWith("file:") && uploaded !== undefined) {
    if (!source.endsWith(".js")) throw Error("script-source");
    return parseScript(source, uploaded);
  }
  if (isAbsolute(source) && source.endsWith(".js")) {
    const file = Bun.file(source);
    if (!(await file.stat()).isFile() || file.size > limit)
      throw Error("script-size");
    return parseScript(source, await file.text());
  }
  const url = new URL(source);
  if (
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      )) ||
    url.username ||
    url.password
  )
    throw Error("script-source");
  const res = await fetch(githubDownloadUrl(url.href, accelerator), {
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    credentials: "omit",
  });
  if (
    !res.ok ||
    !res.body ||
    res.headers.get("content-type")?.includes("text/html")
  )
    throw Error("script-download");
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw Error("script-size");
    }
    chunks.push(value);
  }
  return parseScript(source, Buffer.concat(chunks).toString("utf8"));
}

export function normalizeScriptParams(
  fields: Record<string, Field>,
  input: Record<string, unknown>,
  prefixed = true,
): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(fields)) {
    const raw = prefixed ? input["param." + key] : input[key];
    if (!prefixed) {
      const expected = field.type === "integer" ? "number" : field.type;
      if (raw !== undefined && typeof raw !== expected)
        throw Error("script-fields");
      if (raw === undefined && field.required && field.default === undefined)
        throw Error("script-fields");
    }
    if (field.type === "boolean") {
      if (prefixed) {
        params[key] = raw !== undefined && raw !== "false" && raw !== "0";
      } else {
        params[key] =
          raw === undefined ? Boolean(field.default ?? false) : Boolean(raw);
      }
      continue;
    }

    if (field.type === "number" || field.type === "integer") {
      const candidate =
        raw === undefined || raw === ""
          ? !prefixed && field.default !== undefined
            ? field.default
            : ""
          : raw;
      const num =
        typeof candidate === "number"
          ? candidate
          : typeof candidate === "string" && candidate.trim()
            ? Number(candidate)
            : NaN;
      if (!Number.isFinite(num)) throw Error("script-fields");
      if (field.type === "integer" && !Number.isInteger(num))
        throw Error("script-fields");
      if (field.min !== undefined && num < field.min)
        throw Error("script-fields");
      if (field.max !== undefined && num > field.max)
        throw Error("script-fields");
      params[key] = num;
      continue;
    }

    const str =
      raw === undefined
        ? !prefixed && typeof field.default === "string"
          ? field.default
          : ""
        : String(raw);
    if (field.required && !str.trim()) throw Error("script-fields");
    if (field.maxLength !== undefined && str.length > field.maxLength)
      throw Error("script-fields");
    if (field.enum && !field.enum.includes(str)) throw Error("script-fields");
    if (field.format === "date" && str && !/^\d{4}-\d{2}-\d{2}$/.test(str))
      throw Error("script-fields");
    if (field.format === "url" && str) {
      try {
        const u = new URL(str);
        if (!["http:", "https:"].includes(u.protocol)) throw Error();
      } catch {
        throw Error("script-fields");
      }
    }
    if (field.pattern && str && !new RegExp(field.pattern).test(str))
      throw Error("script-fields");
    params[key] = str;
  }
  return params;
}
