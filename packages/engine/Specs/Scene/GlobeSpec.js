import {
  Cartesian3,
  Cartographic,
  Color,
  HeadingPitchRoll,
  JulianDate,
  NearFarScalar,
  Rectangle,
} from "@cesium/core";
import {
  CesiumTerrainProvider,
  DirectionalLight,
  EllipsoidTerrainProvider,
  Globe,
  HeightmapTerrainData,
  Material,
  SingleTileImageryProvider,
  createElevationBandMaterial,
} from "../../index.js";
import { createWebGPUScene } from "../../../../Specs/createScene.js";
import {
  expectWebGPUPixels,
  readWebGPUScenePixels,
} from "../../../../Specs/webgpu.js";
import pollToPromise from "../../../../Specs/pollToPromise.js";

describe(
  "Scene/Globe",
  function () {
    let scene;
    let globe;
    const background = new Uint8Array([0, 0, 0, 255]);

    beforeAll(async function () {
      scene = await createWebGPUScene();
    });

    afterAll(function () {
      scene?.destroyForSpecs();
    });

    beforeEach(function () {
      globe = new Globe();
      scene.globe = globe;
    });

    afterEach(function () {
      scene.globe = undefined;
    });

    /**
     * Repeatedly calls render until the load queue is empty. Returns a promise that resolves
     * when the load queue is empty.
     */
    function updateUntilDone(globe) {
      // update until the load queue is empty.
      return pollToPromise(function () {
        globe._surface._debug.enableDebugOutput = true;
        scene.render();
        return globe.tilesLoaded;
      });
    }

    it("recomputes terrain height at the same position after exaggeration changes", async function () {
      const position = Cartographic.fromDegrees(1.0, 1.0);
      scene.camera.setView({
        destination: Rectangle.fromDegrees(0.9, 0.9, 1.1, 1.1),
      });
      await updateUntilDone(globe);

      const height = globe.getHeight(position);
      expect(height).toBeDefined();
      expect(globe.getHeight(position)).toEqual(height);

      const { verticalExaggeration, verticalExaggerationRelativeHeight } =
        scene;
      try {
        scene.verticalExaggeration = 2.0;
        scene.verticalExaggerationRelativeHeight = 100.0;
        scene.renderForSpecs();
        expect(globe.getHeight(position)).toBeLessThan(height - 50.0);
      } finally {
        scene.verticalExaggeration = verticalExaggeration;
        scene.verticalExaggerationRelativeHeight =
          verticalExaggerationRelativeHeight;
      }
    });

    it("renders with enableLighting", async function () {
      globe.enableLighting = true;

      const layerCollection = globe.imageryLayers;
      layerCollection.removeAll();
      const provider = await SingleTileImageryProvider.fromUrl(
        "Data/Images/Red16x16.png",
      );
      layerCollection.addImageryProvider(provider);

      scene.camera.setView({
        destination: new Rectangle(0.0001, 0.0001, 0.0025, 0.0025),
      });

      await updateUntilDone(globe);
      scene.globe.show = false;
      expect(await readWebGPUScenePixels(scene)).toEqual(background);
      scene.globe.show = true;
      expect(await readWebGPUScenePixels(scene)).not.toEqual(background);
    });

    it("renders with dynamicAtmosphereLighting", async function () {
      globe.enableLighting = true;
      globe.dynamicAtmosphereLighting = true;

      const layerCollection = globe.imageryLayers;
      layerCollection.removeAll();
      const provider = await SingleTileImageryProvider.fromUrl(
        "Data/Images/Red16x16.png",
      );
      layerCollection.addImageryProvider(provider);

      scene.camera.setView({
        destination: new Rectangle(0.0001, 0.0001, 0.0025, 0.0025),
      });

      await updateUntilDone(globe);
      scene.globe.show = false;
      expect(await readWebGPUScenePixels(scene)).toEqual(background);
      scene.globe.show = true;
      expect(await readWebGPUScenePixels(scene)).not.toEqual(background);
    });

    it("renders with dynamicAtmosphereLightingFromSun", async function () {
      globe.enableLighting = true;
      globe.dynamicAtmosphereLighting = true;
      globe.dynamicAtmosphereLightingFromSun = true;

      const layerCollection = globe.imageryLayers;
      layerCollection.removeAll();
      const provider = await SingleTileImageryProvider.fromUrl(
        "Data/Images/Red16x16.png",
      );
      layerCollection.addImageryProvider(provider);

      scene.camera.setView({
        destination: new Rectangle(0.0001, 0.0001, 0.0025, 0.0025),
      });

      await updateUntilDone(globe);
      scene.globe.show = false;
      expect(await readWebGPUScenePixels(scene)).toEqual(background);
      scene.globe.show = true;
      expect(await readWebGPUScenePixels(scene)).not.toEqual(background);
    });

    it("renders with showWaterEffect set to false", async function () {
      globe.showWaterEffect = false;

      const layerCollection = globe.imageryLayers;
      layerCollection.removeAll();
      const provider = await SingleTileImageryProvider.fromUrl(
        "Data/Images/Red16x16.png",
      );

      layerCollection.addImageryProvider(provider);

      scene.camera.setView({
        destination: new Rectangle(0.0001, 0.0001, 0.0025, 0.0025),
      });

      await updateUntilDone(globe);
      scene.globe.show = false;
      expect(await readWebGPUScenePixels(scene)).toEqual(background);
      scene.globe.show = true;
      expect(await readWebGPUScenePixels(scene)).not.toEqual(background);
    });

    it("renders reflective waves only on masked water", async function () {
      const terrain = new EllipsoidTerrainProvider();
      Object.defineProperty(terrain, "hasWaterMask", { value: true });
      spyOn(terrain, "requestTileGeometry").and.callFake(() =>
        Promise.resolve(
          new HeightmapTerrainData({
            buffer: new Uint8Array(16 * 16),
            width: 16,
            height: 16,
            waterMask: new Uint8Array([255]),
          }),
        ),
      );
      globe.terrainProvider = terrain;
      globe.baseColor = Color.BLACK;
      globe.showGroundAtmosphere = false;
      scene.camera.setView({
        destination: new Rectangle(0.0001, 0.0001, 0.0025, 0.0025),
      });

      const originalLight = scene.light;
      scene.light = new DirectionalLight({
        direction: new Cartesian3(-1.0, 0.0, 0.0),
      });
      try {
        await updateUntilDone(globe);
        await pollToPromise(() => {
          scene.renderForSpecs();
          return globe._oceanNormalMap !== undefined;
        });
        const water = await readWebGPUScenePixels(scene);
        expect(water[2]).toBeGreaterThan(0);

        globe.showWaterEffect = false;
        const terrainColor = await readWebGPUScenePixels(scene);
        expect(terrainColor).toEqual(background);
      } finally {
        scene.light = originalLight;
      }
    });

    it("blends an elevation band over the terrain color", async function () {
      globe.showGroundAtmosphere = false;
      globe.baseColor = Color.BLUE;
      scene.camera.setView({
        destination: new Rectangle(0.0001, 0.0001, 0.0025, 0.0025),
      });
      await updateUntilDone(globe);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 255, 255]);

      const color = Color.RED.withAlpha(0.5);
      const material = createElevationBandMaterial({
        scene,
        layers: [
          {
            entries: [
              { height: -10.0, color },
              { height: 10.0, color },
            ],
          },
        ],
      });
      try {
        globe.material = material;
        expectWebGPUPixels(
          await readWebGPUScenePixels(scene),
          [128, 0, 127, 255],
          1,
        );
      } finally {
        globe.material = undefined;
        material.destroy();
      }
    });

    it("composes an elevation ramp and contour in a globe Fabric material", async function () {
      globe.showGroundAtmosphere = false;
      globe.baseColor = Color.BLUE;
      scene.camera.setView({
        destination: new Rectangle(0.0001, 0.0001, 0.0025, 0.0025),
      });
      await updateUntilDone(globe);

      const image = document.createElement("canvas");
      image.width = 2;
      image.height = 1;
      const context = image.getContext("2d");
      context.fillStyle = "red";
      context.fillRect(0, 0, 1, 1);
      context.fillStyle = "green";
      context.fillRect(1, 0, 1, 1);
      const material = new Material({
        fabric: {
          materials: {
            contour: { type: Material.ElevationContourType },
            ramp: {
              type: Material.ElevationRampType,
              uniforms: { image, minimumHeight: 0.0, maximumHeight: 100.0 },
            },
          },
          components: {
            diffuse: "mix(ramp.diffuse, contour.diffuse, contour.alpha)",
            alpha: "max(ramp.alpha, contour.alpha)",
          },
        },
      });
      try {
        globe.material = material;
        // The first update queues uploads for canvas-backed material images.
        await readWebGPUScenePixels(scene);
        expectWebGPUPixels(
          await readWebGPUScenePixels(scene),
          [255, 0, 0, 255],
        );
      } finally {
        globe.material = undefined;
        material.destroy();
      }
    });

    it("ImageryLayersUpdated event fires when layer is added, hidden, shown, moved, or removed", async function () {
      let timesEventRaised = 0;
      globe.imageryLayersUpdatedEvent.addEventListener(function () {
        ++timesEventRaised;
      });

      const layerCollection = globe.imageryLayers;
      layerCollection.removeAll();
      const provider = await SingleTileImageryProvider.fromUrl(
        "Data/Images/Red16x16.png",
      );
      const layer = layerCollection.addImageryProvider(provider);
      layerCollection.addImageryProvider(provider);
      await updateUntilDone(globe);
      expect(timesEventRaised).toEqual(2);

      layer.show = false;
      await updateUntilDone(globe);
      expect(timesEventRaised).toEqual(3);

      layer.show = true;
      await updateUntilDone(globe);
      expect(timesEventRaised).toEqual(4);

      layerCollection.raise(layer);
      await updateUntilDone(globe);
      expect(timesEventRaised).toEqual(5);

      layerCollection.remove(layer);
      await updateUntilDone(globe);
      expect(timesEventRaised).toEqual(6);
    });

    it("terrainProviderChanged event fires", async function () {
      const terrainProvider = await CesiumTerrainProvider.fromUrl(
        "Data/CesiumTerrainTileJson/QuantizedMeshWithVertexNormals",
        {
          requestVertexNormals: true,
        },
      );

      const spyListener = jasmine.createSpy("listener");
      globe.terrainProviderChanged.addEventListener(spyListener);

      globe.terrainProvider = terrainProvider;

      expect(spyListener).toHaveBeenCalledWith(terrainProvider);
    });

    it("tilesLoaded return true when tile load queue is empty", async function () {
      expect(globe.tilesLoaded).toBe(true);

      globe._surface._tileLoadQueueHigh.length = 2;
      expect(globe.tilesLoaded).toBe(false);

      globe._surface._tileLoadQueueHigh.length = 0;
      expect(globe.tilesLoaded).toBe(true);

      globe._surface._tileLoadQueueMedium.length = 2;
      expect(globe.tilesLoaded).toBe(false);

      globe._surface._tileLoadQueueMedium.length = 0;
      expect(globe.tilesLoaded).toBe(true);

      globe._surface._tileLoadQueueLow.length = 2;
      expect(globe.tilesLoaded).toBe(false);

      globe._surface._tileLoadQueueLow.length = 0;
      expect(globe.tilesLoaded).toBe(true);

      const terrainProvider = await CesiumTerrainProvider.fromUrl(
        "Data/CesiumTerrainTileJson/QuantizedMeshWithVertexNormals",
        {
          requestVertexNormals: true,
        },
      );

      globe.terrainProvider = terrainProvider;
      scene.render();
      expect(globe.tilesLoaded).toBe(false);
    });

    it("renders terrain with enableLighting", async function () {
      const time = new JulianDate(2557522.0);
      globe.enableLighting = true;

      const layerCollection = globe.imageryLayers;
      layerCollection.removeAll();
      const imageryProvider = await SingleTileImageryProvider.fromUrl(
        "Data/Images/Red16x16.png",
      );
      layerCollection.addImageryProvider(imageryProvider);
      const terrainProvider = await CesiumTerrainProvider.fromUrl(
        "Data/CesiumTerrainTileJson/QuantizedMeshWithVertexNormals",
        {
          requestVertexNormals: true,
        },
      );

      globe.terrainProvider = terrainProvider;
      scene.camera.setView({
        destination: new Rectangle(0.0001, 0.0001, 0.0025, 0.0025),
      });

      await updateUntilDone(globe);
      const litPixels = await readWebGPUScenePixels(scene, undefined, time);
      expect(litPixels).not.toEqual(background);

      globe.enableLighting = false;
      const unlitPixels = await readWebGPUScenePixels(scene, undefined, time);
      expect(litPixels[0]).toBeLessThan(unlitPixels[0]);

      scene.globe.show = false;
      expect(await readWebGPUScenePixels(scene, undefined, time)).toEqual(
        background,
      );
    });

    it("renders terrain with lambertDiffuseMultiplier", async function () {
      const renderOptions = {
        scene: scene,
        time: new JulianDate(2557522.0),
      };
      globe.enableLighting = true;

      const layerCollection = globe.imageryLayers;
      layerCollection.removeAll();
      const imageryProvider = await SingleTileImageryProvider.fromUrl(
        "Data/Images/Red16x16.png",
      );
      layerCollection.addImageryProvider(imageryProvider);
      const terrainProvider = await CesiumTerrainProvider.fromUrl(
        "Data/CesiumTerrainTileJson/QuantizedMeshWithVertexNormals",
        {
          requestVertexNormals: true,
        },
      );

      globe.terrainProvider = terrainProvider;
      scene.camera.setView({
        destination: new Rectangle(0.0001, 0.0001, 0.0025, 0.0025),
      });

      await updateUntilDone(globe);
      let initialRgba;
      await expectAsync(Promise.resolve(renderOptions)).toRenderAndCall(
        async function (rgba) {
          initialRgba = rgba;
          await expectAsync(Promise.resolve(renderOptions)).notToRender([
            0, 0, 0, 255,
          ]);
        },
      );
      globe.lambertDiffuseMultiplier = 10.0;
      await expectAsync(Promise.resolve(renderOptions)).notToRender(
        initialRgba,
      );
    });

    it("renders terrain with vertexShadowDarkness", async function () {
      const renderOptions = {
        scene: scene,
        time: new JulianDate(2557522.0),
      };
      globe.enableLighting = true;

      const layerCollection = globe.imageryLayers;
      layerCollection.removeAll();
      const imageryProvider = await SingleTileImageryProvider.fromUrl(
        "Data/Images/Red16x16.png",
      );
      layerCollection.addImageryProvider(imageryProvider);
      const terrainProvider = await CesiumTerrainProvider.fromUrl(
        "Data/CesiumTerrainTileJson/QuantizedMeshWithVertexNormals",
        {
          requestVertexNormals: true,
        },
      );

      globe.terrainProvider = terrainProvider;
      scene.camera.setView({
        destination: new Rectangle(0.0001, 0.0001, 0.0025, 0.0025),
      });

      await updateUntilDone(globe);
      let initialRgba;
      await expectAsync(Promise.resolve(renderOptions)).toRenderAndCall(
        async function (rgba) {
          initialRgba = rgba;
          await expectAsync(Promise.resolve(renderOptions)).notToRender([
            0, 0, 0, 255,
          ]);
          globe.vertexShadowDarkness = 0.1;
          await expectAsync(Promise.resolve(renderOptions)).notToRender(
            initialRgba,
          );
        },
      );
    });

    it("renders with hue shift", async function () {
      const layerCollection = globe.imageryLayers;
      layerCollection.removeAll();
      const provider = await SingleTileImageryProvider.fromUrl(
        "Data/Images/Blue.png",
      );
      layerCollection.addImageryProvider(provider);

      scene.camera.flyHome(0.0);

      await updateUntilDone(globe);
      scene.globe.show = false;
      expect(await readWebGPUScenePixels(scene)).toEqual(background);
      scene.globe.show = true;
      const original = await readWebGPUScenePixels(scene);
      expect(original).not.toEqual(background);

      globe.atmosphereHueShift = 0.1;
      const shifted = await readWebGPUScenePixels(scene);
      expect(shifted).not.toEqual(background);
      expect(shifted).not.toEqual(original);
    });

    it("renders with saturation shift", async function () {
      const layerCollection = globe.imageryLayers;
      layerCollection.removeAll();
      const provider = await SingleTileImageryProvider.fromUrl(
        "Data/Images/Blue.png",
      );
      layerCollection.addImageryProvider(provider);

      scene.camera.flyHome(0.0);

      await updateUntilDone(globe);
      scene.globe.show = false;
      expect(await readWebGPUScenePixels(scene)).toEqual(background);
      scene.globe.show = true;
      const original = await readWebGPUScenePixels(scene);
      expect(original).not.toEqual(background);

      globe.atmosphereSaturationShift = 0.1;
      const shifted = await readWebGPUScenePixels(scene);
      expect(shifted).not.toEqual(background);
      expect(shifted).not.toEqual(original);
    });

    it("renders with brightness shift", async function () {
      const layerCollection = globe.imageryLayers;
      layerCollection.removeAll();
      const provider = await SingleTileImageryProvider.fromUrl(
        "Data/Images/Blue.png",
      );
      layerCollection.addImageryProvider(provider);

      scene.camera.flyHome(0.0);

      await updateUntilDone(globe);
      scene.globe.show = false;
      expect(await readWebGPUScenePixels(scene)).toEqual(background);
      scene.globe.show = true;
      const original = await readWebGPUScenePixels(scene);
      expect(original).not.toEqual(background);

      globe.atmosphereBrightnessShift = 0.1;
      const shifted = await readWebGPUScenePixels(scene);
      expect(shifted).not.toEqual(background);
      expect(shifted).not.toEqual(original);
    });

    it("applies back face culling", async function () {
      scene.camera.setView({
        destination: new Rectangle(0.0001, 0.0001, 0.0025, 0.0025),
      });

      await updateUntilDone(globe);
      globe.backFaceCulling = true;
      scene.render();
      let command = scene.frameState.commandList[0];
      expect(command.renderState.cull.enabled).toBe(true);
      globe.backFaceCulling = false;
      scene.render();
      command = scene.frameState.commandList[0];
      expect(command.renderState.cull.enabled).toBe(false);
    });

    it("shows terrain skirts", async function () {
      scene.camera.setView({
        destination: new Rectangle(0.0001, 0.0001, 0.0025, 0.0025),
      });

      await updateUntilDone(globe);
      globe.showSkirts = true;
      scene.render();
      let command = scene.frameState.commandList[0];
      const indexCount = command.count;
      expect(indexCount).toBe(command.owner.data.renderedMesh.indices.length);

      globe.showSkirts = false;
      scene.render();
      command = scene.frameState.commandList[0];
      expect(command.count).toBeLessThan(indexCount);
      expect(command.count).toBe(
        command.owner.data.renderedMesh.indexCountWithoutSkirts,
      );
    });

    it("gets underground color", function () {
      expect(globe.undergroundColor).toEqual(Color.BLACK);
    });

    it("sets underground color", async function () {
      globe.undergroundColor = Color.RED;

      scene.camera.setView({
        destination: new Cartesian3(
          -524251.65918537375,
          -5316355.5357514685,
          3400179.253223899,
        ),
        orientation: new HeadingPitchRoll(
          0.22779127099032603,
          -0.7030060668670961,
          0.0024147223687949193,
        ),
      });

      await updateUntilDone(globe);
      expect(await readWebGPUScenePixels(scene)).toEqual(
        new Uint8Array([255, 0, 0, 255]),
      );
    });

    it("gets underground color by distance", function () {
      expect(globe.undergroundColorAlphaByDistance).toBeDefined();
    });

    it("sets underground color by distance", async function () {
      globe.baseColor = Color.BLACK;
      globe.undergroundColor = Color.RED;
      const radius = globe.ellipsoid.maximumRadius;
      globe.undergroundColorAlphaByDistance = new NearFarScalar(
        radius * 0.25,
        0.0,
        radius * 2.0,
        1.0,
      );

      scene.camera.setView({
        destination: new Cartesian3(
          -524251.65918537375,
          -5316355.5357514685,
          3400179.253223899,
        ),
        orientation: new HeadingPitchRoll(
          0.24245689061958142,
          -0.445653254172905,
          0.0024147223687949193,
        ),
      });

      await updateUntilDone(globe);
      const pixels = await readWebGPUScenePixels(scene);
      expect(pixels[0]).toBeGreaterThan(0);
      expect(pixels[0]).toBeLessThan(255);
    });

    it("throws if underground color by distance far is less than near", function () {
      expect(function () {
        globe.undergroundColorAlphaByDistance = new NearFarScalar(
          1.0,
          0.0,
          0.0,
          1.0,
        );
      }).toThrowDeveloperError();
    });
  },
  "WebGL",
);
