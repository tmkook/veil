import * as playwright from "playwright-core";
import { compileScript, maxResultBytes } from "./scripts";
import type { LaunchOptions, HostMessage, WorkerMessage } from "./api";
import { workerChannel } from "./channel";
import { withCapture } from "./capture";

const send = (message: WorkerMessage) => process.send!(message);
const bridge = workerChannel(send);
const pending = new Map<number, PromiseWithResolvers<string>>();
let seq = 0;
process.on("disconnect", () => process.exit());
process.on("message", async (message: HostMessage) => {
  if ("channel" in message) {
    bridge.dispatch(message.channel);
    return;
  }
  if ("id" in message) {
    const waiter = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) waiter?.reject(Error(message.error));
    else waiter?.resolve(message.guid!);
    return;
  }
  const { code, params, profile, timeoutMs } = message;
  async function launch(options: LaunchOptions = {}) {
    const id = ++seq;
    const response = Promise.withResolvers<string>();
    pending.set(id, response);
    send({ id, options });
    const page = bridge.page(await response.promise);
    page.setDefaultTimeout(timeoutMs);
    return withCapture(page);
  }
  const logger =
    (level: "info" | "warn") =>
    (...parts: unknown[]) =>
      send({ level, parts: parts.map(String) });
  try {
    // Trusted local JavaScript, executed in this disposable Bun process.
    const run = compileScript(code);
    const result = await run(
      launch,
      params,
      profile,
      logger("info"),
      logger("warn"),
      playwright,
    );
    if (pending.size) throw Error("Missing await");
    const json = JSON.stringify(result ?? null);
    if (Buffer.byteLength(json) > maxResultBytes)
      throw Error("script-result-size");
    send({ done: true, result: JSON.parse(json) });
  } catch (e) {
    send({
      done: true,
      error: (e instanceof Error ? e.message : String(e)).slice(0, 500),
    });
  }
});
