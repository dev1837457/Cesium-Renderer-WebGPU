import { writeFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { expect } from "./test.js";

const upstream = process.env.CESIUM_WEBGL_BUILD;
export const hasUpstream = Boolean(upstream);

export async function openUpstream(page, baseURL) {
  const root = resolve(upstream);
  await page.route("**/__cesium_webgl__/**", async (route) => {
    const requestPath = new URL(route.request().url()).pathname;
    const relative = decodeURIComponent(
      requestPath.split("/__cesium_webgl__/")[1],
    );
    const path = resolve(root, relative);
    if (!path.startsWith(root + sep)) {
      await route.abort();
      return;
    }
    // Module workers require a JavaScript MIME type on every browser.
    await route.fulfill({
      path,
      contentType: extname(path) === ".js" ? "text/javascript" : undefined,
    });
  });
  await page.goto(new URL("/Specs/e2e/cesium.html", baseURL).href);
  await page.evaluate(() => {
    window.CESIUM_BASE_URL = "/__cesium_webgl__/";
  });
  await page.addScriptTag({ url: "/__cesium_webgl__/Cesium.js" });
}

export async function compareCanvases(
  page,
  actual,
  reference,
  testInfo,
  limit,
) {
  for (const [name, screenshot] of [
    ["webgpu", actual],
    ["upstream-webgl", reference],
  ]) {
    const path = testInfo.outputPath(`${name}.png`);
    await writeFile(path, screenshot);
    await testInfo.attach(name, { path, contentType: "image/png" });
  }
  const result = await page.evaluate(
    async ([actual, reference, radius]) => {
      async function decode(base64) {
        const image = new Image();
        image.src = `data:image/png;base64,${base64}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(image, 0, 0);
        return ctx.getImageData(0, 0, canvas.width, canvas.height);
      }
      const [gpu, gl] = await Promise.all([decode(actual), decode(reference)]);
      const pixels = gl.width * gl.height;
      let changed = 0;
      let visible = 0;
      let visibleGpu = 0;
      let error = 0;
      let saturatedGpu = 0;
      let saturatedGl = 0;
      const referenceMask =
        radius === undefined ? undefined : new Uint8Array(pixels);
      const actualMask =
        radius === undefined ? undefined : new Uint8Array(pixels);
      function isSaturated(data, i) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const maximum = Math.max(r, g, b);
        return maximum > 200 && maximum - Math.min(r, g, b) > 130;
      }
      for (let i = 0; i < gl.data.length; i += 4) {
        let difference = 0;
        let backgroundDifference = 0;
        let gpuBackgroundDifference = 0;
        for (let c = 0; c < 3; c++) {
          const channelError = Math.abs(gpu.data[i + c] - gl.data[i + c]);
          error += channelError;
          difference = Math.max(difference, channelError);
          backgroundDifference = Math.max(
            backgroundDifference,
            Math.abs(gl.data[i + c] - gl.data[c]),
          );
          gpuBackgroundDifference = Math.max(
            gpuBackgroundDifference,
            Math.abs(gpu.data[i + c] - gpu.data[c]),
          );
        }
        changed += Number(difference > 32);
        const glForeground = Number(backgroundDifference > 24);
        const gpuForeground = Number(gpuBackgroundDifference > 24);
        visible += glForeground;
        visibleGpu += gpuForeground;
        if (referenceMask !== undefined) {
          referenceMask[i / 4] = glForeground;
          actualMask[i / 4] = gpuForeground;
        }
        saturatedGpu += Number(isSaturated(gpu.data, i));
        saturatedGl += Number(isSaturated(gl.data, i));
      }
      function countNearby(source, target) {
        let matches = 0;
        for (let i = 0; i < pixels; i++) {
          if (!source[i]) {
            continue;
          }
          const x = i % gl.width;
          const y = Math.floor(i / gl.width);
          let found = false;
          for (
            let row = Math.max(0, y - radius);
            row <= Math.min(gl.height - 1, y + radius) && !found;
            row++
          ) {
            const start = row * gl.width;
            for (
              let col = Math.max(0, x - radius);
              col <= Math.min(gl.width - 1, x + radius);
              col++
            ) {
              if (target[start + col]) {
                found = true;
                break;
              }
            }
          }
          matches += Number(found);
        }
        return matches;
      }

      const foregroundOverlap =
        referenceMask === undefined
          ? undefined
          : Math.min(
              countNearby(referenceMask, actualMask) / Math.max(1, visible),
              countNearby(actualMask, referenceMask) / Math.max(1, visibleGpu),
            );
      return {
        dimensionsMatch: gpu.width === gl.width && gpu.height === gl.height,
        changedRatio: changed / pixels,
        meanError: error / (pixels * 3),
        visibleRatio: visible / pixels,
        visibleGpuRatio: visibleGpu / pixels,
        saturatedRatio: Math.min(saturatedGpu, saturatedGl) / pixels,
        foregroundOverlap,
      };
    },
    [
      actual.toString("base64"),
      reference.toString("base64"),
      limit.minimumForegroundOverlap === undefined ? undefined : 2,
    ],
  );
  const diagnostic = JSON.stringify(result);
  expect(result.dimensionsMatch, diagnostic).toBe(true);
  const minimumVisibleRatio = limit.minimumVisibleRatio ?? 0.01;
  expect(result.visibleRatio, diagnostic).toBeGreaterThan(minimumVisibleRatio);
  expect(result.visibleGpuRatio, diagnostic).toBeGreaterThan(
    minimumVisibleRatio,
  );
  expect(
    result.visibleGpuRatio / result.visibleRatio,
    diagnostic,
  ).toBeGreaterThan(limit.minimumRelativeCoverage ?? 0.6);
  expect(result.changedRatio, diagnostic).toBeLessThan(limit.changedRatio);
  expect(result.meanError, diagnostic).toBeLessThan(limit.meanError);
  if (limit.minimumForegroundOverlap !== undefined) {
    expect(
      result.foregroundOverlap,
      `Foreground overlap. ${diagnostic}`,
    ).toBeGreaterThan(limit.minimumForegroundOverlap);
  }
  if (limit.minimumSaturatedRatio !== undefined) {
    expect(result.saturatedRatio, diagnostic).toBeGreaterThan(
      limit.minimumSaturatedRatio,
    );
  }
}
