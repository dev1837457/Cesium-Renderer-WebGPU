import { test, expect } from "./test.js";
import { compareCanvases, hasUpstream, openUpstream } from "./visualParity.js";

test("visual parity rejects sparse foreground in the wrong region", async ({
  page,
}, testInfo) => {
  const images = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 100;
    const context = canvas.getContext("2d");
    return [20, 80].map((x) => {
      context.fillStyle = "black";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = "rgb(64, 64, 64)";
      context.fillRect(x, 50, 8, 5);
      return canvas.toDataURL("image/png").split(",")[1];
    });
  });
  const [actual, reference] = images.map((base64) =>
    Buffer.from(base64, "base64"),
  );
  await expect(
    compareCanvases(page, actual, reference, testInfo, {
      changedRatio: 0.009,
      meanError: 0.65,
      minimumVisibleRatio: 0.003,
      minimumForegroundOverlap: 0.5,
    }),
  ).rejects.toThrow(/Foreground overlap/);
});

for (const workload of [
  "textured-tiles",
  "textured-tiles-no-globe",
  "textured-tiles-msaa",
  "instanced-tiles",
  "point-cloud",
  "terrain-imagery",
  "single-tile-orientation",
  "globe-2d",
  "globe-2d-wrapped",
  "shadowed-tiles",
  "postprocess-msaa",
  "voxels",
  "voxels-orthographic",
  "voxels-multilevel",
  "voxels-transparent-shell",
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
      await compareCanvases(
        page,
        webgpu.screenshot,
        webgl.screenshot,
        testInfo,
        workload === "point-cloud"
          ? {
              changedRatio: 0.009,
              meanError: 0.65,
              minimumVisibleRatio: 0.003,
              minimumForegroundOverlap: 0.5,
            }
          : { changedRatio: 0.12, meanError: 12 },
      );
      if (workload === "voxels-multilevel") {
        for (const { voxelSamples } of [webgl, webgpu]) {
          expect(voxelSamples.backgroundMiss).toBe(true);
          expect(voxelSamples.foreground).toHaveLength(2);
          for (const sample of voxelSamples.foreground) {
            expect(sample.level).toBe(2);
            expect(sample.color).toHaveLength(4);
          }
        }
        expect(webgpu.voxelSamples.foreground).toEqual(
          webgl.voxelSamples.foreground,
        );
      }
      if (workload.startsWith("textured-tiles")) {
        expect(webgl.depthSamples.map(({ tile }) => tile)).toEqual([
          true,
          false,
        ]);
        expect(webgpu.depthSamples.map(({ tile }) => tile)).toEqual([
          true,
          false,
        ]);
        for (let i = 0; i < webgl.depthSamples.length; ++i) {
          const reference = webgl.depthSamples[i].position;
          const actual = webgpu.depthSamples[i].position;
          if (workload === "textured-tiles-no-globe" && i === 1) {
            expect(reference).toHaveLength(0);
            expect(actual).toHaveLength(0);
            continue;
          }
          expect(reference).toHaveLength(3);
          expect(actual).toHaveLength(3);
          const distance = Math.hypot(
            actual[0] - reference[0],
            actual[1] - reference[1],
            actual[2] - reference[2],
          );
          // The renderers reconstruct the ray using different pixel conventions.
          expect(distance).toBeLessThan(2.0);
        }
      }
    } finally {
      await reference.close();
    }
  });
}

async function renderFixture(page, workload, webgpu) {
  await page.bringToFront();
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
        msaaSamples: workload === "textured-tiles-msaa" ? 4 : 1,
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
      const wrappedGlobe = workload === "globe-2d-wrapped";
      const noGlobe = workload === "textured-tiles-no-globe";
      const transparentShell = workload === "voxels-transparent-shell";
      const fixtureName = wrappedGlobe
        ? "globe-2d"
        : workload === "textured-tiles-msaa" || noGlobe
          ? "textured-tiles"
          : transparentShell
            ? "voxels-multilevel"
            : workload;
      // Use both sides of a shell with too little opacity to stop its rays
      // at the first interval.
      const fixture = transparentShell
        ? await workloads[fixtureName](Cesium, scene, {
            opacity: 0.08,
            fullShell: true,
          })
        : await workloads[fixtureName](Cesium, scene);
      if (noGlobe) {
        scene.globe = undefined;
      }
      if (wrappedGlobe) {
        scene.camera.setView({
          destination: Cesium.Cartesian3.fromDegrees(178, 0, 5000000),
        });
      }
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
      const commands = scene.frameState.commandList.length;
      const depthSamples = [];
      if (fixtureName === "textured-tiles" && readyFrames === 4) {
        const pixels = [
          new Cesium.Cartesian2(146, 250),
          new Cesium.Cartesian2(72, 160),
        ];
        if (noGlobe && webgpu) {
          // An ID pick must leave the depth from the displayed frame intact.
          for (const pixel of pixels) {
            await scene.pick(pixel, 1, 1);
          }
        }
        const worldPositions = await Promise.all(
          pixels.map((pixel) => scene.pickPosition(pixel)),
        );
        for (const position of worldPositions) {
          depthSamples.push({
            position: position ? Cesium.Cartesian3.pack(position, []) : [],
          });
        }
        for (let i = 0; i < pixels.length; ++i) {
          const picked = await scene.pick(pixels[i], 1, 1);
          depthSamples[i].tile = picked instanceof Cesium.Cesium3DTileFeature;
        }
      }
      return {
        depthSamples,
        voxelSamples: transparentShell
          ? undefined
          : await fixture.pickSamples?.(),
        ready: readyFrames === 4,
        assets: readyFrames === 4 ? undefined : fixture.assets?.(),
        errors,
        commands,
      };
    },
    { moduleUrl, workload, webgpu },
  );
  expect(result.errors).toEqual([]);
  const renderer = webgpu ? "WebGPU" : "WebGL";
  expect(
    result.ready,
    `${renderer} startup: ${JSON.stringify(result.assets)}`,
  ).toBe(true);
  expect(result.commands).toBeGreaterThan(0);
  return {
    screenshot: await page.locator("canvas").screenshot(),
    depthSamples: result.depthSamples,
    voxelSamples: result.voxelSamples,
  };
}
