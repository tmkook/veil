import { dirname, join } from "node:path";
import type { Page } from "playwright-core";
import type { ChannelMessage } from "./api";

// Playwright's in-process transport uses these internal classes. Keep the
// dependency pinned and exercise this bridge when upgrading playwright-core.
const lib = join(
  dirname(require.resolve("playwright-core/package.json")),
  "lib",
);
type Send = (message: ChannelMessage) => void;

export function hostChannel(page: Page, send: Send) {
  const {
    DispatcherConnection,
    RootDispatcher,
    PlaywrightDispatcher,
  } = require(join(lib, "server/index.js"));
  const browser = page.context().browser();
  if (!browser) throw Error("script-browser");
  const impl = (browser as any)._connection.toImpl(browser);
  // Only attach this profile's browser. No listening port or debug URL.
  const connection = new DispatcherConnection(false);
  connection.onmessage = (channel: unknown) => send({ channel });
  const root = new RootDispatcher(connection);
  try {
    new PlaywrightDispatcher(root, impl.attribution.playwright, {
      preLaunchedBrowser: impl,
      sharedBrowser: true,
    });
  } catch (e) {
    root._dispose();
    throw e;
  }
  return {
    browser,
    guid: (target: Page): string => (target as any)._guid,
    dispatch: (channel: unknown): Promise<void> => connection.dispatch(channel),
    async dispose() {
      connection.onmessage = () => {};
      try {
        await root.stopPendingOperations(Error("Script finished"));
      } finally {
        root._dispose();
      }
    },
  };
}

export function workerChannel(send: Send) {
  const { Connection } = require(join(lib, "client/connection.js"));
  const { nodePlatform } = require(join(lib, "server/utils/nodePlatform.js"));
  const connection = new Connection(nodePlatform);
  connection.onmessage = (channel: unknown) => send({ channel });
  let attached = false;
  return {
    dispatch: (channel: unknown) => connection.dispatch(channel),
    page(guid: string): Page {
      if (!attached) {
        const pw = connection.getObjectWithKnownName("Playwright");
        const browser = pw._initializer.preLaunchedBrowser._object;
        browser._connectToBrowserType(pw[browser._name], {}, undefined);
        attached = true;
      }
      const page = connection.getObjectWithKnownName(guid);
      if (!page) throw Error("script-page");
      return page;
    },
  };
}
