import { test, expect } from "./test.js";

async function openWebGPUViewer(cesiumPage, page) {
  await page.addInitScript(() => {
    for (const Canvas of [HTMLCanvasElement, globalThis.OffscreenCanvas]) {
      if (Canvas === undefined) {
        continue;
      }
      const getContext = Canvas.prototype.getContext;
      Canvas.prototype.getContext = function (type, ...options) {
        if (
          type === "webgl" ||
          type === "webgl2" ||
          type === "experimental-webgl"
        ) {
          throw new Error(
            "This Viewer fixture requires a standalone WebGPU renderer.",
          );
        }
        return getContext.call(this, type, ...options);
      };
    }
  });
  await cesiumPage.goto();
  const available = await page.evaluate(
    async () => !!(await navigator.gpu?.requestAdapter()),
  );
  if (process.env.CESIUM_REQUIRE_WEBGPU === "1") {
    expect(available, "A WebGPU adapter is required").toBe(true);
  } else {
    test.skip(!available, "A WebGPU adapter is required");
  }
}

for (const useOIT of [false, true]) {
  test(`WebGPU renders and picks 3D Tiles over terrain and imagery with ${useOIT ? "weighted translucency" : "alpha blending"}`, async ({
    cesiumPage,
    page,
  }) => {
    test.setTimeout(45000);
    await openWebGPUViewer(cesiumPage, page);

    const result = await page.evaluate(async (useOIT) => {
      // Exercise the alpha-blending path with only core WebGPU features.
      const deviceWithCoreFeatures = useOIT
        ? undefined
        : await (await navigator.gpu.requestAdapter()).requestDevice();
      const viewer = await Cesium.Viewer.create("cesiumContainer", {
        baseLayer: false,
        baseLayerPicker: false,
        contextOptions: { device: deviceWithCoreFeatures },
        geocoder: false,
        msaaSamples: 4,
        orderIndependentTranslucency: useOIT,
        skyAtmosphere: false,
        skyBox: false,
        terrainProvider: new Cesium.CustomHeightmapTerrainProvider({
          width: 16,
          height: 16,
          callback: () => new Float32Array(16 * 16).fill(1200),
        }),
        useDefaultRenderLoop: false,
      });
      const scene = viewer.scene;
      const context = scene.context;
      const { device } = context;
      scene.rethrowRenderErrors = true;
      device.pushErrorScope("validation");

      try {
        scene.globe.showGroundAtmosphere = false;
        scene.fog.enabled = false;
        scene.globe.imageryLayers.addImageryProvider(
          new Cesium.GridImageryProvider(),
        );

        const assets = "/Specs/Data/Cesium3DTiles/WebGPU";
        const opaque = await Cesium.Cesium3DTileset.fromUrl(
          `${assets}/tileset.json`,
        );
        const overlay = await Cesium.Cesium3DTileset.fromUrl(
          `${assets}/overlay.json`,
        );
        scene.primitives.add(opaque);
        scene.primitives.add(overlay);
        scene.camera.setView({
          destination: Cesium.Cartesian3.fromDegrees(0, 0, 600000),
          orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
        });
        let imageryVisible = false;
        let terrainHeight;
        const terrainSample = Cesium.Cartographic.fromDegrees(0.05, 0.06);
        const terrainDeadline = performance.now() + 20000;
        while (performance.now() < terrainDeadline) {
          viewer.render();
          await device.queue.onSubmittedWorkDone();
          terrainHeight = scene.globe.getHeight(terrainSample);
          imageryVisible = scene.frameState.commandList.some(
            (command) => command.uniformMap?.u_dayTextures?.().length > 0,
          );
          if (
            imageryVisible &&
            terrainHeight > 1000 &&
            opaque._selectedTiles.length &&
            overlay._selectedTiles.length
          ) {
            break;
          }
          await new Promise(requestAnimationFrame);
        }

        const center = new Cesium.Cartesian2(
          Math.floor(scene.canvas.clientWidth / 2),
          Math.floor(scene.canvas.clientHeight / 2),
        );
        const picked = await scene.pickAsync(center);

        async function sampleCenter() {
          let pixels;
          const endFrame = context.endFrame;
          context.endFrame = function () {
            this.endFrame = endFrame;
            pixels = this.readPixels({
              x: Math.floor(this.drawingBufferWidth / 2),
              y: Math.floor(this.drawingBufferHeight / 2),
              width: 1,
              height: 1,
            });
          };
          try {
            viewer.render();
            return Array.from(await pixels);
          } finally {
            context.endFrame = endFrame;
          }
        }

        const blended = await sampleCenter();
        const usedOIT = scene.environmentState.useOIT;
        overlay.modelMatrix = Cesium.Matrix4.fromTranslation(
          new Cesium.Cartesian3(-20000, 0, 0),
        );
        const occluded = await sampleCenter();

        const grayscale = scene.postProcessStages.add(
          Cesium.PostProcessStageLibrary.createBlackAndWhiteStage(),
        );
        const postProcessedTiles = await sampleCenter();
        scene.postProcessStages.remove(grayscale);

        // Leave only a point drawn after the globe and 3D Tiles passes. The
        // post-process stage must see that point's depth without depth picking.
        scene.useDepthPicking = false;
        scene.globe.show = false;
        opaque.show = false;
        overlay.show = false;
        const points = scene.primitives.add(
          new Cesium.PointPrimitiveCollection({
            blendOption: Cesium.BlendOption.OPAQUE,
          }),
        );
        const point = points.add({
          position: Cesium.Cartesian3.fromDegrees(0, 0, 25000),
          pixelSize: 24,
        });
        const depthStage = new Cesium.PostProcessStage({
          textureBindings: ["depthTexture"],
          fragmentShader: `
              @group(0) @binding(0) var depthTexture: texture_depth_2d;
              @fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
                let texel = vec2i(uv * vec2f(textureDimensions(depthTexture)));
                let depth = textureLoad(depthTexture, texel, 0);
                return select(vec4f(1.0, 0.0, 0.0, 1.0), vec4f(0.0, 1.0, 0.0, 1.0),
                  depth > 0.0 && depth < 1.0);
              }`,
        });
        const sibling =
          Cesium.PostProcessStageLibrary.createBlackAndWhiteStage();
        const inner = new Cesium.PostProcessStageComposite({
          stages: [sibling, depthStage],
          inputPreviousStageTexture: false,
        });
        const depthStages = scene.postProcessStages.add(
          new Cesium.PostProcessStageComposite({
            stages: [
              Cesium.PostProcessStageLibrary.createBrightnessStage(),
              inner,
            ],
          }),
        );
        const postProcessed = await sampleCenter();
        sibling.enabled = false;
        point.show = false;
        const emptyDepth = await sampleCenter();
        scene.postProcessStages.remove(depthStages);

        // A stage can still read IDs explicitly after selection is cleared.
        point.show = true;
        const idStage = scene.postProcessStages.add(
          new Cesium.PostProcessStage({
            textureBindings: ["czm_idTexture"],
            fragmentShader: `
              @group(0) @binding(0) var ids: texture_2d<f32>;
              @fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
                let texel = vec2i(uv * vec2f(textureDimensions(ids)));
                let hasId = any(textureLoad(ids, texel, 0) != vec4f(0.0));
                return select(vec4f(1.0, 0.0, 0.0, 1.0), vec4f(0.0, 1.0, 0.0, 1.0), hasId);
              }`,
          }),
        );
        idStage.selected = [];
        const populatedIds = await sampleCenter();
        idStage.selected = undefined;
        const clearedIds = await sampleCenter();
        const validationError = await device.popErrorScope();
        return {
          blended,
          clearedIds,
          populatedIds,
          emptyDepth,
          occluded,
          postProcessed,
          postProcessedTiles,
          imageryVisible,
          terrainHeight,
          usedOIT,
          pickedOverlay: picked?.primitive === overlay,
          validationError: validationError?.message,
        };
      } finally {
        viewer.destroy();
        deviceWithCoreFeatures?.destroy();
      }
    }, useOIT);

    expect(result.validationError).toBeUndefined();
    expect(result.imageryVisible).toBe(true);
    expect(result.terrainHeight).toBeGreaterThan(1000);
    expect(result.terrainHeight).toBeLessThan(1400);
    expect(result.usedOIT).toBe(useOIT);
    expect(result.pickedOverlay).toBe(true);
    expect(result.blended[0]).toBeGreaterThan(110);
    expect(result.blended[0]).toBeLessThan(135);
    expect(result.blended[1]).toBeGreaterThan(130);
    expect(result.occluded[0]).toBeGreaterThan(225);
    expect(result.occluded[1]).toBeLessThan(80);
    const [red, green, blue, alpha] = result.postProcessedTiles;
    expect(red).toBeGreaterThan(0);
    expect(red).toBe(green);
    expect(red).toBe(blue);
    expect(alpha).toBe(255);
    expect(result.postProcessed).toEqual([0, 255, 0, 255]);
    expect(result.emptyDepth).toEqual([255, 0, 0, 255]);
    expect(result.populatedIds).toEqual([0, 255, 0, 255]);
    expect(result.clearedIds).toEqual([255, 0, 0, 255]);
  });
}

test("WebGPU Viewer selects an entity through the canvas input handler", async ({
  cesiumPage,
  page,
}) => {
  await openWebGPUViewer(cesiumPage, page);
  const position = await page.evaluate(async () => {
    const viewer = await Cesium.Viewer.create("cesiumContainer", {
      baseLayer: false,
      baseLayerPicker: false,
      geocoder: false,
      navigationInstructionsInitiallyVisible: false,
      globe: false,
      skyAtmosphere: false,
      skyBox: false,
    });
    window.testViewer = viewer;
    viewer.scene.rethrowRenderErrors = true;
    const entity = viewer.entities.add({
      id: "webgpu-pick-target",
      position: Cesium.Cartesian3.fromDegrees(0, 0, 1000),
      point: { pixelSize: 24, color: Cesium.Color.YELLOW },
    });
    viewer.camera.setView({
      destination: Cesium.Cartesian3.fromDegrees(0, 0, 50000),
      orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
    });
    await new Promise((resolve) => {
      const remove = viewer.scene.postRender.addEventListener(() => {
        if (viewer.dataSourceDisplay.ready) {
          remove();
          resolve();
        }
      });
    });
    const position = Cesium.SceneTransforms.worldToWindowCoordinates(
      viewer.scene,
      entity.position.getValue(viewer.clock.currentTime),
    );
    const result = await viewer.scene.pickAsync(position);
    return { x: position.x, y: position.y, picked: result?.id?.id };
  });
  expect(position.picked).toBe("webgpu-pick-target");

  const canvas = await page.locator(".cesium-widget canvas").boundingBox();
  await page.mouse.click(canvas.x + position.x, canvas.y + position.y);
  await expect
    .poll(() => page.evaluate(() => window.testViewer.selectedEntity?.id))
    .toBe("webgpu-pick-target");
  await page.evaluate(() => window.testViewer.destroy());
});
