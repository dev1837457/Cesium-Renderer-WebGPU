import { test, expect } from "./test.js";
import { compareCanvases, hasUpstream, openUpstream } from "./visualParity.js";

for (const workload of [
  "textured-tiles",
  "terrain-imagery",
  "shadowed-tiles",
  "voxels",
]) {
  test(`WebGPU matches upstream WebGL for ${workload}`, async ({
    cesiumPage,
    page,
    context,
    baseURL,
  }, testInfo) => {
    test.setTimeout(60000);
    test.skip(
      !hasUpstream,
      "Set CESIUM_WEBGL_BUILD to a built upstream checkout",
    );
    await cesiumPage.goto();
    const reference = await context.newPage();
    try {
      await openUpstream(reference, baseURL);
      const webgl = await renderFixture(reference, workload, false);
      const webgpu = await renderFixture(page, workload, true);
      await compareCanvases(page, webgpu, webgl, testInfo, {
        changedRatio: 0.12,
        meanError: 12,
      });
    } finally {
      await reference.close();
    }
  });
}

async function renderFixture(page, workload, webgpu) {
  const moduleUrl = "/scripts/renderer-benchmark/workloads.js";
  const result = await page.evaluate(
    async ({ moduleUrl, workload, webgpu }) => {
      const { workloads } = await import(moduleUrl);
      const canvas = document.createElement("canvas");
      canvas.width = 480;
      canvas.height = 320;
      document.body.append(canvas);
      const options = {
        canvas,
        msaaSamples: 1,
        contextOptions: webgpu
          ? undefined
          : { webgl: { preserveDrawingBuffer: true } },
      };
      const scene = webgpu
        ? await Cesium.Scene.create(options)
        : new Cesium.Scene(options);
      scene.rethrowRenderErrors = true;
      scene.fog.enabled = false;
      const errors = [];
      scene.context.device?.addEventListener("uncapturederror", ({ error }) => {
        errors.push(error.message);
      });
      const date = Cesium.JulianDate.fromIso8601("2026-06-01T17:00:00Z");
      const fixture = await workloads[workload](Cesium, scene);
      const deadline = performance.now() + 20000;
      let readyFrames = 0;
      while (readyFrames < 4 && performance.now() < deadline) {
        await new Promise(requestAnimationFrame);
        scene.initializeFrame();
        scene.render(date);
        const globeReady =
          scene.globe === undefined ||
          (scene.globe.tilesLoaded &&
            scene.frameState.commandList.some(
              (command) => command.uniformMap?.u_dayTextures?.().length > 0,
            ));
        readyFrames = fixture.ready() && globeReady ? readyFrames + 1 : 0;
      }
      await scene.context.device?.queue.onSubmittedWorkDone();
      return {
        ready: readyFrames === 4,
        errors,
        commands: scene.frameState.commandList.length,
      };
    },
    { moduleUrl, workload, webgpu },
  );
  expect(result.errors).toEqual([]);
  expect(result.ready).toBe(true);
  expect(result.commands).toBeGreaterThan(0);
  return page.locator("canvas").screenshot();
}
