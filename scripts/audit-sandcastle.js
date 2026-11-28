import { chromium, webkit } from "@playwright/test";
import { globSync } from "node:fs";
import { basename, dirname } from "node:path";
import auditInteractions from "./audit-sandcastle-interactions.js";

const interact = process.env.SANDCASTLE_AUDIT_INTERACTIONS === "1";
const engine = process.env.SANDCASTLE_BROWSER ?? "chromium";
const launchers = { chromium, webkit };
const launcher = launchers[engine];
if (launcher === undefined) {
  throw new Error(`Unsupported gallery browser ${engine}.`);
}
const baseURL = process.env.SANDCASTLE_AUDIT_URL ?? "http://localhost:8080";
const examples = [
  ...new Set(
    globSync("packages/sandcastle/gallery/**/sandcastle.yaml").map((path) =>
      basename(dirname(path)),
    ),
  ),
].sort();
const slugs = process.argv.slice(2);
for (const slug of slugs) {
  if (!examples.includes(slug)) {
    throw new Error(`Unknown Sandcastle example ${slug}.`);
  }
}

async function launchBrowser() {
  const browser = await launcher.launch(
    engine === "chromium"
      ? {
          executablePath: process.env.CHROME_BIN,
          args: [
            "--enable-unsafe-webgpu",
            "--disable-background-timer-throttling",
            "--disable-renderer-backgrounding",
          ],
        }
      : {},
  );
  const context = await browser.newContext({
    viewport: { width: 960, height: 540 },
  });
  await context.addInitScript(() => {
    const probe = {
      complete: false,
      webgpu: 0,
      submissions: 0,
      webgl: 0,
      errors: [],
    };
    globalThis.sandcastleAudit = probe;
    globalThis.addEventListener("message", (event) => {
      if (
        event.data?.id !== "sandcastle-bridge" ||
        event.origin !== globalThis.location.origin
      ) {
        return;
      }
      const message = event.data.message;
      if (message?.type === "runComplete") {
        probe.complete = true;
      } else if (message?.type === "consoleError") {
        probe.errors.push(message.error);
      }
    });
    const getContext = globalThis.HTMLCanvasElement.prototype.getContext;
    globalThis.HTMLCanvasElement.prototype.getContext = function (
      type,
      ...args
    ) {
      const result = getContext.call(this, type, ...args);
      if (type === "webgpu" && result) {
        probe.webgpu++;
      } else if (["webgl", "webgl2", "experimental-webgl"].includes(type)) {
        probe.webgl++;
      }
      return result;
    };
    if (globalThis.GPUQueue) {
      const submit = globalThis.GPUQueue.prototype.submit;
      globalThis.GPUQueue.prototype.submit = function (...args) {
        const result = submit.apply(this, args);
        probe.submissions++;
        return result;
      };
      const requestDevice = globalThis.GPUAdapter.prototype.requestDevice;
      globalThis.GPUAdapter.prototype.requestDevice = async function (...args) {
        const device = await requestDevice.apply(this, args);
        device.addEventListener("uncapturederror", ({ error }) =>
          probe.errors.push(error.message),
        );
        return device;
      };
    }
    globalThis.addEventListener("unhandledrejection", ({ reason }) =>
      probe.errors.push(reason?.message ?? String(reason)),
    );
  });

  return { browser, context };
}

const queue = slugs.length === 0 ? examples : slugs;
const concurrency = Number(process.env.SANDCASTLE_AUDIT_WORKERS ?? 2);
if (!Number.isInteger(concurrency) || concurrency < 1) {
  throw new Error("SANDCASTLE_AUDIT_WORKERS must be a positive integer.");
}
await Promise.all(
  Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    let session;
    let uses = 0;
    try {
      while (queue.length > 0) {
        const slug = queue.shift();
        let record;
        for (let attempt = 0; attempt < 2; attempt++) {
          // Periodically recycle the GPU process during long gallery sweeps.
          if (
            session === undefined ||
            uses === 12 ||
            !session.browser.isConnected()
          ) {
            await session?.browser.close().catch(() => {});
            session = await launchBrowser();
            uses = 0;
          }
          uses++;
          try {
            record = await auditExample(session.context, slug);
          } catch (error) {
            if (
              session.browser.isConnected() &&
              !/has been closed|target crashed/i.test(error.message)
            ) {
              throw error;
            }
            record = {
              slug,
              complete: false,
              infrastructureError: "Browser or context closed",
            };
          }
          if (record.infrastructureError === undefined) {
            break;
          }
          await session.browser.close().catch(() => {});
          session = undefined;
        }
        process.stdout.write(
          `${JSON.stringify({ browser: engine, ...record })}\n`,
        );
        if (
          !record.complete ||
          record.errors?.length ||
          record.webgl ||
          (record.webgpu && !record.submissions)
        ) {
          process.exitCode = 1;
        }
      }
    } finally {
      await session?.browser.close().catch(() => {});
    }
  }),
);

function requestLabel(url) {
  const { origin, pathname, protocol } = new URL(url);
  // Keep credentials carried in query strings out of the audit log.
  if (protocol !== "https:" && protocol !== "http:") {
    return protocol;
  }
  return origin === new URL(baseURL).origin ? pathname : origin + pathname;
}

async function auditExample(context, slug) {
  const page = await context.newPage();
  let pageCrashed = false;
  page.on("crash", () => {
    pageCrashed = true;
  });
  const errors = [];
  const actions = [];
  const failedRequests = new Set();
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 400) {
      failedRequests.add(
        `${response.status()} ${requestLabel(response.url())}`,
      );
    }
  });
  page.on("requestfailed", (request) => {
    const reason = request.failure()?.errorText;
    if (reason !== "net::ERR_ABORTED" && reason !== "Load request cancelled") {
      failedRequests.add(`${reason} ${requestLabel(request.url())}`);
    }
  });
  try {
    await page.goto(
      new URL(
        `/Apps/Sandcastle2/standalone.html?id=${encodeURIComponent(slug)}`,
        baseURL,
      ).href,
      {
        waitUntil: "domcontentloaded",
        timeout: 15000,
      },
    );
    await page.waitForFunction(
      () => globalThis.sandcastleAudit.complete,
      undefined,
      { timeout: 12000 },
    );
    // Give content requests and the initial render loop time to report failures.
    await page.waitForTimeout(1500);
    if (interact) {
      await auditInteractions(page, actions);
      await page.waitForTimeout(700);
    }
  } catch (error) {
    errors.push(error.message);
  }

  if (pageCrashed || page.isClosed()) {
    await page.close().catch(() => {});
    return {
      slug,
      complete: false,
      infrastructureError: "Example page closed before the audit finished",
    };
  }

  const probes = await Promise.all(
    page
      .frames()
      .map((frame) =>
        frame.evaluate(() => globalThis.sandcastleAudit).catch(() => undefined),
      ),
  );
  await page.close();
  const active = probes.filter(Boolean);
  return {
    slug,
    ...(interact ? { actions } : {}),
    complete: active.some((probe) => probe.complete),
    webgpu: active.reduce((total, probe) => total + probe.webgpu, 0),
    submissions: active.reduce((total, probe) => total + probe.submissions, 0),
    webgl: active.reduce((total, probe) => total + probe.webgl, 0),
    errors: [
      ...new Set([...errors, ...active.flatMap((probe) => probe.errors)]),
    ].map((error) => error.replace(/(https?:\/\/[^?\s]+)\?[^\s]+/g, "$1")),
    failedRequests: [...failedRequests].slice(0, 20),
  };
}
