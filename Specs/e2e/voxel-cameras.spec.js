import { test, expect } from "./test.js";
import { compareCanvases, hasUpstream, openUpstream } from "./visualParity.js";

for (const orthographic of [false, true]) {
  const camera = orthographic ? "orthographic" : "perspective";
  test(`renders procedural voxel in ${camera} camera`, async ({
    cesiumPage,
    page,
    context,
    baseURL,
  }, testInfo) => {
    test.setTimeout(60000);
    await cesiumPage.goto();
    const actual = await captureVoxel(page, orthographic, true);
    if (!hasUpstream) {
      await expect(page.locator("canvas").first()).toHaveScreenshot();
      return;
    }
    const reference = await context.newPage();
    try {
      await openUpstream(reference, baseURL);
      const expected = await captureVoxel(reference, orthographic, false);
      await compareCanvases(page, actual, expected, testInfo, {
        changedRatio: 0.18,
        meanError: 18,
        // The procedural voxel is the only highly saturated part of the scene.
        minimumSaturatedRatio: 0.01,
      });
    } finally {
      await reference.close();
    }
  });
}

async function captureVoxel(page, orthographic, webgpu) {
  const ready = await page.evaluate(
    async ({ orthographic, webgpu }) => {
      const options = {
        baseLayer: Cesium.ImageryLayer.fromProviderAsync(
          Cesium.TileMapServiceImageryProvider.fromUrl(
            Cesium.buildModuleUrl("Assets/Textures/NaturalEarthII"),
          ),
        ),
        baseLayerPicker: false,
        geocoder: false,
        animation: false,
        timeline: false,
        sceneModePicker: false,
        homeButton: false,
        navigationHelpButton: false,
        useDefaultRenderLoop: false,
        contextOptions: webgpu
          ? undefined
          : { webgl: { preserveDrawingBuffer: true } },
      };
      const viewer = webgpu
        ? await Cesium.Viewer.create("cesiumContainer", options)
        : new Cesium.Viewer("cesiumContainer", options);

      const { scene, camera } = viewer;
      camera.setView({
        destination: new Cesium.Cartesian3(
          20463166.456674013,
          24169216.80790143,
          15536221.507601531,
        ),
        orientation: new Cesium.HeadingPitchRoll(
          6.283185307179586,
          -1.5680902263173198,
          0,
        ),
      });

      if (orthographic) {
        camera.switchToOrthographicFrustum();
      }

      const globalTransform = Cesium.Matrix4.fromScale(
        Cesium.Cartesian3.fromElements(
          Cesium.Ellipsoid.WGS84.maximumRadius,
          Cesium.Ellipsoid.WGS84.maximumRadius,
          Cesium.Ellipsoid.WGS84.maximumRadius,
        ),
      );

      function ProceduralSingleTileVoxelProvider(shape) {
        this.shape = shape;
        this.minBounds = Cesium.VoxelShapeType.getMinBounds(shape).clone();
        this.maxBounds = Cesium.VoxelShapeType.getMaxBounds(shape).clone();
        this.dimensions = new Cesium.Cartesian3(8, 8, 8);
        this.names = ["color"];
        this.types = [Cesium.MetadataType.VEC4];
        this.componentTypes = [Cesium.MetadataComponentType.FLOAT32];
        this.globalTransform = globalTransform;
        this.availableLevels = 1;
      }

      const scratchColor = new Cesium.Color();

      ProceduralSingleTileVoxelProvider.prototype.requestData = function (
        options,
      ) {
        if (options.tileLevel >= 1) {
          return Promise.reject(`No tiles available beyond level 0`);
        }

        const dimensions = this.dimensions;
        const voxelCount = dimensions.x * dimensions.y * dimensions.z;
        const type = this.types[0];
        const channelCount = Cesium.MetadataType.getComponentCount(type);
        const dataColor = new Float32Array(voxelCount * channelCount);

        const randomSeed = dimensions.y * dimensions.x + dimensions.x;
        Cesium.Math.setRandomNumberSeed(randomSeed);
        const hue = Cesium.Math.nextRandomNumber();

        for (let z = 0; z < dimensions.z; z++) {
          for (let y = 0; y < dimensions.y; y++) {
            const indexZY = z * dimensions.y * dimensions.x + y * dimensions.x;
            for (let x = 0; x < dimensions.x; x++) {
              const lerperX = x / (dimensions.x - 1);
              const lerperY = y / (dimensions.y - 1);
              const lerperZ = z / (dimensions.z - 1);

              const h = hue + lerperX * 0.5 - lerperY * 0.3 + lerperZ * 0.2;
              const s = 1.0 - lerperY * 0.2;
              const v = 0.5 + 2.0 * (lerperZ - 0.5) * 0.2;
              const color = Cesium.Color.fromHsl(h, s, v, 1.0, scratchColor);

              const index = (indexZY + x) * channelCount;
              dataColor[index + 0] = color.red;
              dataColor[index + 1] = color.green;
              dataColor[index + 2] = color.blue;
              dataColor[index + 3] = 0.75;
            }
          }
        }

        const content = Cesium.VoxelContent.fromMetadataArray([dataColor]);
        return Promise.resolve(content);
      };

      const provider = new ProceduralSingleTileVoxelProvider(
        Cesium.VoxelShapeType.BOX,
      );

      const customShader = new Cesium.CustomShader({
        fragmentShaderText: webgpu
          ? `fn fragmentMain(fsInput: FragmentInput, material: ptr<function, ModelMaterial>) {
      (*material).diffuse = fsInput.metadata.color.rgb;
      let transparency = 1.0 - fsInput.metadata.color.a;

      // To mimic light scattering, use exponential decay
      let thickness = fsInput.voxel.travelDistance * 16.0;
      (*material).alpha = 1.0 - pow(transparency, thickness);
  }`
          : `void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
      material.diffuse = fsInput.metadata.color.rgb;
      material.alpha = 1.0 - pow(1.0 - fsInput.metadata.color.a, fsInput.voxel.travelDistance * 16.0);
    }`,
      });

      const primitive = scene.primitives.add(
        new Cesium.VoxelPrimitive({ provider, customShader }),
      );
      scene.rethrowRenderErrors = true;
      const date = Cesium.JulianDate.fromIso8601("2023-12-25T14:00:00Z");
      viewer.clock.currentTime = date;
      const deadline = performance.now() + 20000;
      let readyFrames = 0;
      while (readyFrames < 5 && performance.now() < deadline) {
        await new Promise(requestAnimationFrame);
        viewer.render();
        readyFrames =
          scene.globe.tilesLoaded &&
          primitive.ready &&
          scene.frameState.commandList.some(
            (command) => command.pass === Cesium.Pass.VOXELS,
          )
            ? readyFrames + 1
            : 0;
      }
      await scene.context.device?.queue.onSubmittedWorkDone();
      return readyFrames === 5;
    },
    { orthographic, webgpu },
  );
  expect(ready, "The voxel draw command must be ready").toBe(true);
  return page.locator("canvas").first().screenshot();
}
