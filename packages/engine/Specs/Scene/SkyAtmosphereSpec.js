import { Cartesian3, Ellipsoid, Math as CesiumMath } from "@cesium/core";
import {
  DynamicAtmosphereLightingType,
  SceneMode,
  SkyAtmosphere,
} from "../../index.js";
import { createWebGPUScene } from "../../../../Specs/createScene.js";
import {
  readWebGPUScenePixels,
  withWebGPUValidation,
} from "../../../../Specs/webgpu.js";

describe(
  "Scene/SkyAtmosphere",
  function () {
    let scene;
    const background = new Uint8Array([0, 0, 0, 255]);

    beforeAll(async function () {
      scene = await createWebGPUScene();
    });

    afterAll(function () {
      scene?.destroyForSpecs();
    });

    beforeEach(function () {
      scene.mode = SceneMode.SCENE3D;
    });

    it("draws sky with camera in atmosphere", async function () {
      const s = new SkyAtmosphere();

      expect(await readWebGPUScenePixels(scene)).toEqual(background);
      scene.render();

      const command = s.update(scene.frameState);
      expect(command).toBeDefined();
      const { context } = scene;
      await withWebGPUValidation(context, () =>
        context.executeOffscreen(command),
      );

      s.destroy();
    });

    it("draws sky with camera in space", async function () {
      const s = new SkyAtmosphere();

      expect(await readWebGPUScenePixels(scene)).toEqual(background);
      scene.render();

      const command = s.update(scene.frameState);
      expect(command).toBeDefined();
      const { context } = scene;
      await withWebGPUValidation(context, () =>
        context.executeOffscreen(command),
      );

      s.destroy();
    });

    it("draws sky with dynamic lighting (scene light source)", async function () {
      const s = new SkyAtmosphere();
      s.setDynamicLighting(DynamicAtmosphereLightingType.SCENE_LIGHT);

      expect(await readWebGPUScenePixels(scene)).toEqual(background);
      scene.render();

      const command = s.update(scene.frameState);
      expect(command).toBeDefined();
      expect(s._radiiAndDynamicAtmosphereColor.z).toBe(1);
      const { context } = scene;
      await withWebGPUValidation(context, () =>
        context.executeOffscreen(command),
      );

      s.destroy();
    });

    it("draws sky with dynamic lighting (sunlight)", async function () {
      const s = new SkyAtmosphere();
      s.setDynamicLighting(DynamicAtmosphereLightingType.SUNLIGHT);

      expect(await readWebGPUScenePixels(scene)).toEqual(background);
      scene.render();

      const command = s.update(scene.frameState);
      expect(command).toBeDefined();
      expect(s._radiiAndDynamicAtmosphereColor.z).toBe(2);
      const { context } = scene;
      await withWebGPUValidation(context, () =>
        context.executeOffscreen(command),
      );

      s.destroy();
    });

    it("draws sky with dynamic lighting off", async function () {
      const s = new SkyAtmosphere();
      s.setDynamicLighting(DynamicAtmosphereLightingType.NONE);

      expect(await readWebGPUScenePixels(scene)).toEqual(background);
      scene.render();

      const command = s.update(scene.frameState);
      expect(command).toBeDefined();
      expect(s._radiiAndDynamicAtmosphereColor.z).toBe(0);
      const { context } = scene;
      await withWebGPUValidation(context, () =>
        context.executeOffscreen(command),
      );

      s.destroy();
    });

    it("draws sky with color correction active", async function () {
      const oldSkyAtmosphere = scene.skyAtmosphere;
      const s = new SkyAtmosphere();

      scene.skyAtmosphere = s;
      scene.environmentState.isReadyForAtmosphere = true;

      scene.camera.setView({
        destination: Cartesian3.fromDegrees(-75.5847, 40.0397, 1000.0),
        orientation: {
          heading: -CesiumMath.PI_OVER_TWO,
          pitch: 0.2,
          roll: 0.0,
        },
      });

      try {
        const color = await readWebGPUScenePixels(scene);
        expect(color).not.toEqual(background);
        s.hueShift = 0.5;
        const shifted = await readWebGPUScenePixels(scene);
        expect(shifted).not.toEqual(background);
        expect(shifted).not.toEqual(color);
      } finally {
        scene.skyAtmosphere = oldSkyAtmosphere;
        s.destroy();
      }
    });

    it("does not render when show is false", async function () {
      const s = new SkyAtmosphere();
      s.show = false;

      expect(await readWebGPUScenePixels(scene)).toEqual(background);
      scene.render();

      const command = s.update(scene.frameState);
      expect(command).not.toBeDefined();
    });

    it("does not render in 2D", async function () {
      const s = new SkyAtmosphere();

      expect(await readWebGPUScenePixels(scene)).toEqual(background);
      scene.mode = SceneMode.SCENE2D;
      scene.render();

      const command = s.update(scene.frameState);
      expect(command).not.toBeDefined();
    });

    it("does not render without a color pass", function () {
      const s = new SkyAtmosphere();

      scene.frameState.passes.render = false;

      const command = s.update(scene.frameState);
      expect(command).not.toBeDefined();
    });

    it("gets ellipsoid", function () {
      const s = new SkyAtmosphere(Ellipsoid.UNIT_SPHERE);
      expect(s.ellipsoid).toEqual(Ellipsoid.UNIT_SPHERE);
    });

    it("isDestroyed", function () {
      const s = new SkyAtmosphere();
      expect(s.isDestroyed()).toEqual(false);
      s.destroy();
      expect(s.isDestroyed()).toEqual(true);
    });
  },
  "WebGL",
);
