import { chromium } from "@playwright/test";
import express from "express";
import { mkdir, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  optionalWorkloads,
  workloads,
} from "./renderer-benchmark/workloads.js";

const checkouts = process.argv.slice(2).map((path) => resolve(path));
if (checkouts.length === 0) {
  throw new Error("Pass one or more built Cesium checkouts as arguments.");
}

function envInteger(name, fallback, minimum) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new Error(
      `${name} must be an integer greater than or equal to ${minimum}.`,
    );
  }
  return value;
}

const options = {
  warmup: envInteger("BENCH_WARMUP", 24, 0),
  samples: envInteger("BENCH_SAMPLES", 90, 2),
  gpuSamples: envInteger("BENCH_GPU_SAMPLES", 20, 0),
  gpuBatch: envInteger("BENCH_GPU_BATCH", 1, 1),
  rawTimings: process.env.BENCH_RAW_TIMINGS === "1",
  width: envInteger("BENCH_WIDTH", 960, 1),
  height: envInteger("BENCH_HEIGHT", 540, 1),
  gpuCulling: process.env.BENCH_GPU_CULLING === "1",
  gpuSparseUpdates: process.env.BENCH_GPU_SPARSE === "1",
  gpuSplatSort: process.env.BENCH_GPU_SPLATS === "1",
  fixedCamera: process.env.BENCH_FIXED_CAMERA === "1",
};
// Eight frames of 512 queries fit Dawn's 4096-query limit.
if (options.gpuBatch > 8) {
  throw new Error("BENCH_GPU_BATCH must be at most 8.");
}
const build = process.env.BENCH_BUILD ?? "unminified";
const buildDirectory = { release: "Cesium", unminified: "CesiumUnminified" }[
  build
];
if (typeof buildDirectory !== "string") {
  throw new Error("BENCH_BUILD must be release or unminified.");
}
const softwareGpu = process.env.CESIUM_SOFTWARE_GPU === "1";
const selected =
  process.env.BENCH_WORKLOADS?.split(",") ??
  Object.keys(workloads).filter(
    (workload) => !optionalWorkloads.includes(workload),
  );
for (const name of selected) {
  if (!Object.hasOwn(workloads, name)) {
    throw new Error(
      `Unknown workload: ${name}. Available: ${Object.keys(workloads).join(", ")}.`,
    );
  }
}
const profileDirectory = process.env.BENCH_PROFILE_DIR;
if (profileDirectory) {
  await mkdir(profileDirectory, { recursive: true });
}
const rounds = envInteger("BENCH_ROUNDS", 1, 1);
const timeoutMs = envInteger("BENCH_TIMEOUT_MS", 60000, 1000);

function runWithTimeout(action) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`Workload exceeded ${timeoutMs} ms.`));
    }, timeoutMs);
    action.then(resolve, reject).finally(() => clearTimeout(timeout));
  });
}

const app = express();
app.use(
  "/benchmark",
  express.static(
    fileURLToPath(new URL("./renderer-benchmark/", import.meta.url)),
  ),
);
for (const [index, checkout] of checkouts.entries()) {
  app.use(
    `/checkout/${index}`,
    express.static(checkout, {
      cacheControl: false,
      setHeaders(response) {
        // Both renderers get the finer Performance clock on this fixture origin.
        response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
        response.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
      },
    }),
  );
}
const server = app.listen(0, "127.0.0.1");
let browser;
try {
  await once(server, "listening");
  const { port } = server.address();
  const launch = () =>
    chromium.launch({
      executablePath: process.env.CHROME_BIN,
      args: [
        "--enable-unsafe-webgpu",
        ...(softwareGpu
          ? [
              "--use-gl=angle",
              "--use-angle=swiftshader",
              "--use-webgpu-adapter=swiftshader",
              "--enable-unsafe-swiftshader",
            ]
          : []),
      ],
    });
  for (let round = 0; round < rounds; round++) {
    for (const [workloadIndex, workload] of selected.entries()) {
      // Balance checkout positions across workloads as well as rounds.
      const indices = Array.from(
        checkouts.keys(),
        (index) => (index + round + workloadIndex) % checkouts.length,
      );
      await browser?.close();
      browser = await launch();
      for (const [order, index] of indices.entries()) {
        const checkout = checkouts[index];
        let page;
        try {
          if (!browser.isConnected()) {
            browser = await launch();
          }
          page = await browser.newPage({
            viewport: { width: options.width, height: options.height },
          });
          const url = `http://127.0.0.1:${port}/checkout/${index}`;
          const buildUrl = `${url}/Build/${buildDirectory}`;
          await page.goto(`${url}/Specs/e2e/cesium.html`);
          await page.evaluate((base) => {
            globalThis.CESIUM_BASE_URL = `${base}/`;
            performance.mark("cesium-script-start");
          }, buildUrl);
          await page.addScriptTag({ url: `${buildUrl}/Cesium.js` });
          await page.evaluate(() => performance.mark("cesium-script-loaded"));
          const results = await runWithTimeout(
            page.evaluate(
              async ({ moduleUrl, benchmark }) => {
                const { run } = await import(moduleUrl);
                return run(benchmark);
              },
              {
                moduleUrl: "/benchmark/benchmark-page.js",
                benchmark: {
                  ...options,
                  workload,
                  profile: Boolean(profileDirectory),
                },
              },
            ),
          );
          const session = await page.context().newCDPSession(page);
          const { usedSize, backingStorageSize } = await session.send(
            "Runtime.getHeapUsage",
          );
          await session.send("HeapProfiler.collectGarbage");
          const {
            usedSize: liveUsedSize,
            backingStorageSize: liveBackingStorageSize,
          } = await session.send("Runtime.getHeapUsage");
          if (profileDirectory) {
            await session.send("Profiler.enable");
            await session.send("Profiler.setSamplingInterval", {
              interval: 200,
            });
            await session.send("Profiler.start");
            await page.evaluate(() => globalThis.benchmarkProfileFrames());
            const { profile } = await session.send("Profiler.stop");
            await writeFile(
              resolve(
                profileDirectory,
                `${workload}-${index}-${round + 1}.cpuprofile`,
              ),
              JSON.stringify(profile),
            );
          }
          console.log(
            JSON.stringify({
              checkout,
              workload,
              round: round + 1,
              order: order + 1,
              browser: browser.version(),
              platform: process.platform,
              architecture: process.arch,
              build,
              softwareGpu,
              options,
              ...results,
              jsHeap: {
                usedBytes: usedSize,
                backingStorageBytes: backingStorageSize,
                liveUsedBytes: liveUsedSize,
                liveBackingStorageBytes: liveBackingStorageSize,
              },
            }),
          );
        } catch (error) {
          console.log(
            JSON.stringify({
              checkout,
              workload,
              round: round + 1,
              order: order + 1,
              error: error.message,
            }),
          );
          process.exitCode = 1;
        } finally {
          await page?.close().catch(() => {});
        }
      }
    }
  }
} finally {
  await browser?.close();
  server.close();
}
