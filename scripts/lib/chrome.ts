/**
 * Headless Chrome over the DevTools Protocol, for the scripts that look at the
 * built site or print it. It serves `dist/` itself, so the pages load the way a
 * static host serves them. Chrome is found at `CHROME_PATH` or the usual install
 * locations.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { DIST_DIR } from "../../site/lib/build.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};
const CHROME = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(file => file !== undefined);

type Message = { method: string; sessionId?: string; params: unknown };

export const sleep = (ms: number) =>
  new Promise(resolve => void setTimeout(resolve, ms));

/** Runs in the page: true once diagrams are drawn and figures are defined. */
function settled() {
  const drawn = [
    ...document.querySelectorAll<HTMLElement>("pre[data-diagram]"),
  ].every(pre => pre.dataset.rendered);
  const defined = [
    ...document.querySelectorAll(".interactive > :first-child"),
  ].every(host => host.shadowRoot);
  return document.readyState === "complete" && drawn && defined;
}

function serve(root: string) {
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url!, "http://localhost");
    let file = path.join(root, decodeURIComponent(pathname));
    if (!file.startsWith(root)) {
      response.writeHead(403).end();
      return;
    }
    if (pathname.endsWith("/")) file = path.join(file, "index.html");
    try {
      const body = await readFile(file);
      const type = TYPES[path.extname(file)] ?? "application/octet-stream";
      response.writeHead(200, { "content-type": type }).end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  return new Promise<Server>(resolve => {
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

async function launch(profile: string) {
  const binary = CHROME.find(candidate => existsSync(candidate));
  if (!binary) {
    throw new Error("Chrome was not found; set CHROME_PATH to its binary.");
  }
  const chrome = spawn(
    binary,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--disable-gpu",
      "--hide-scrollbars",
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  const url = await new Promise<string>((resolve, reject) => {
    let output = "";
    const timer = setTimeout(
      () => reject(new Error("Chrome did not start in 20 s.")),
      20_000,
    );
    chrome.stderr.on("data", chunk => {
      output += chunk;
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(output);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    chrome.on("exit", () => reject(new Error("Chrome exited at start.")));
  });
  return { chrome, url };
}

/** A minimal DevTools Protocol client over one WebSocket. */
function connect(url: string) {
  const socket = new WebSocket(url);
  const pending = new Map<
    number,
    { resolve: (result: never) => void; reject: (error: Error) => void }
  >();
  const listeners = new Set<(message: Message) => void>();
  let last = 0;
  socket.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    if (!message.id) {
      for (const listener of listeners) listener(message);
      return;
    }
    const { resolve, reject } = pending.get(message.id)!;
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result as never);
  });
  const send = <Result = unknown>(
    method: string,
    params: object = {},
    sessionId?: string,
  ) =>
    new Promise<Result>((resolve, reject) => {
      pending.set(++last, { resolve, reject });
      socket.send(JSON.stringify({ id: last, method, params, sessionId }));
    });
  const on = (listener: (message: Message) => void) => listeners.add(listener);
  return new Promise<{ send: typeof send; on: typeof on; socket: WebSocket }>(
    (resolve, reject) => {
      socket.addEventListener("error", () =>
        reject(new Error("no connection")),
      );
      socket.addEventListener("open", () => resolve({ send, on, socket }));
    },
  );
}

export type Tab = {
  send: <Result>(method: string, params?: object) => Promise<Result>;
  /** Runs `fn` in the page, with one argument that survives JSON. */
  evaluate: <Value, Input = undefined>(
    fn: (input: Input) => Value | Promise<Value>,
    input?: Input,
  ) => Promise<Value>;
  /** Hears every event of the tab. */
  on: (listener: (method: string, params: unknown) => void) => void;
  /** Goes to a page and waits until its figures are drawn, or gives up. */
  open: (pageUrl: string, seconds?: number) => Promise<void>;
  close: () => Promise<void>;
};

/** Opens one tab on the built site. Call `close` when done. */
export async function openTab(): Promise<Tab> {
  if (!existsSync(path.join(DIST_DIR, "index.html"))) {
    throw new Error("dist/ is missing; run pnpm build first.");
  }
  const profile = await mkdtemp(path.join(tmpdir(), "grimoire-chrome-"));
  const server = await serve(DIST_DIR);
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const { chrome, url } = await launch(profile);
  const browser = await connect(url);
  const { targetId } = await browser.send<{ targetId: string }>(
    "Target.createTarget",
    { url: "about:blank" },
  );
  const { sessionId } = await browser.send<{ sessionId: string }>(
    "Target.attachToTarget",
    { targetId, flatten: true },
  );
  const send = <Result>(method: string, params?: object) =>
    browser.send<Result>(method, params, sessionId);
  await send("Page.enable");
  await send("Runtime.enable");
  const evaluate = async <Value, Input = undefined>(
    fn: (input: Input) => Value | Promise<Value>,
    input?: Input,
  ): Promise<Value> => {
    const { result, exceptionDetails } = await send<{
      result: { value: Value };
      exceptionDetails?: { text: string };
    }>("Runtime.evaluate", {
      expression: `(${fn})(${JSON.stringify(input)})`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.text);
    return result.value;
  };
  return {
    send,
    evaluate,
    on(listener) {
      browser.on(message => {
        if (message.sessionId === sessionId) {
          listener(message.method, message.params);
        }
      });
    },
    async open(pageUrl, seconds = 10) {
      await send("Page.navigate", { url: origin + pageUrl });
      for (let tries = 0; tries < seconds * 8; tries++) {
        await sleep(125);
        if (await evaluate(settled).catch(() => false)) break;
      }
      await sleep(300);
    },
    async close() {
      browser.socket.close();
      // The profile is thrown away, and a Chrome that lingers would keep Node.
      chrome.kill("SIGKILL");
      server.close();
      server.closeAllConnections();
      await sleep(200);
      await rm(profile, { recursive: true, force: true }).catch(() => {});
    },
  };
}
