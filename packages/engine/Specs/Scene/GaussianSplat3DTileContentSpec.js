import {
  HeadingPitchRange,
  Math as CesiumMath,
  PerspectiveFrustum,
} from "@cesium/core";
import {
  Cesium3DTileset,
  ResourceCache,
  RequestScheduler,
  GaussianSplat3DTileContent,
  GaussianSplatSorter,
  GaussianSplatTextureGenerator,
  ModelUtility,
  VertexAttributeSemantic,
} from "../../index.js";
import Cesium3DTilesTester from "../../../../Specs/Cesium3DTilesTester.js";
import { createWebGPUScene } from "../../../../Specs/createScene.js";
import pollToPromise from "../../../../Specs/pollToPromise.js";

describe(
  "Scene/GaussianSplat3DTileContent",
  function () {
    const tilesetUrl = "./Data/Cesium3DTiles/GaussianSplats/tower/tileset.json";

    let scene;
    let options;

    beforeAll(async function () {
      scene = await createWebGPUScene();
    });

    afterAll(function () {
      scene?.destroyForSpecs();
    });

    beforeEach(function () {
      RequestScheduler.clearForSpecs();
      scene.morphTo3D(0.0);

      const camera = scene.camera;
      camera.frustum = new PerspectiveFrustum();
      camera.frustum.aspectRatio =
        scene.drawingBufferWidth / scene.drawingBufferHeight;
      camera.frustum.fov = CesiumMath.toRadians(60.0);

      options = {
        cullRequestsWhileMoving: false,
        maximumScreenSpaceError: 1,
      };
    });

    afterEach(async function () {
      try {
        // Content can become ready before the shared workers finish loading
        // their WASM. Let those requests settle before the next spec resets
        // the request scheduler.
        await Promise.all([
          GaussianSplatSorter._sorterTaskProcessor?._webAssemblyPromise,
          GaussianSplatTextureGenerator._textureTaskProcessor
            ?._webAssemblyPromise,
        ]);
      } finally {
        scene.primitives.removeAll();
        ResourceCache.clearForSpecs();
      }
    });

    async function addSplatTileset() {
      const tileset = scene.primitives.add(
        await Cesium3DTileset.fromUrl(tilesetUrl, options),
      );
      scene.camera.lookAt(
        tileset.boundingSphere.center,
        new HeadingPitchRange(0.0, -1.57, tileset.boundingSphere.radius),
      );
      return tileset;
    }

    it("loads Gaussian Splat content", async function () {
      const tileset = await addSplatTileset();
      const tile = await Cesium3DTilesTester.waitForTileContentReady(
        scene,
        tileset.root,
      );
      const content = tile.content;
      expect(content instanceof GaussianSplat3DTileContent).toBe(true);

      const gltfPrimitive = content.gltfPrimitive;
      expect(gltfPrimitive).toBeDefined();
      expect(gltfPrimitive.attributes.length).toBeGreaterThan(0);
      for (const semantic of [
        VertexAttributeSemantic.POSITION,
        VertexAttributeSemantic.ROTATION,
        VertexAttributeSemantic.SCALE,
        VertexAttributeSemantic.COLOR,
      ]) {
        const { typedArray } = ModelUtility.getAttributeBySemantic(
          gltfPrimitive,
          semantic,
        );
        expect(typedArray.length).toBeGreaterThan(0);
      }
    });

    it("Create and destroy GaussianSplat3DTileContent", async function () {
      const tileset = await addSplatTileset();
      const tile = await Cesium3DTilesTester.waitForTileContentReady(
        scene,
        tileset.root,
      );

      scene.primitives.remove(tileset);
      expect(tileset.isDestroyed()).toBe(true);
      expect(tile.isDestroyed()).toBe(true);
      expect(tile.content).toBeUndefined();
    });

    it("Load multiple instances of Gaussian splat tileset and validate transformed attributes", async function () {
      const tileset = await addSplatTileset();

      const tileset2 = await addSplatTileset();

      const tile = await Cesium3DTilesTester.waitForTileContentReady(
        scene,
        tileset.root,
      );

      const tile2 = await Cesium3DTilesTester.waitForTileContentReady(
        scene,
        tileset2.root,
      );
      const content = tile.content;
      const content2 = tile2.content;

      expect(content).toBeDefined();
      expect(content instanceof GaussianSplat3DTileContent).toBe(true);
      expect(content2).toBeDefined();
      expect(content2 instanceof GaussianSplat3DTileContent).toBe(true);

      await pollToPromise(function () {
        scene.renderForSpecs();
        return (
          tile.content._transformed === true &&
          tile2.content._transformed === true
        );
      });

      const positions1 = tile.content._positions;
      const positions2 = tile2.content._positions;

      expect(positions1.every((p, i) => p === positions2[i])).toBe(true);

      const rotations1 = tile.content._rotations;
      const rotations2 = tile2.content._rotations;

      expect(rotations1.every((r, i) => r === rotations2[i])).toBe(true);

      const scales1 = tile.content._scales;
      const scales2 = tile2.content._scales;

      expect(scales1.every((s, i) => s === scales2[i])).toBe(true);
    });

    it("keeps transformed attribute buffers separate from the original glTF attributes", async function () {
      const tileset = await addSplatTileset();
      const tile = await Cesium3DTilesTester.waitForTileContentReady(
        scene,
        tileset.root,
      );
      const content = tile.content;

      const sourcePositions = ModelUtility.getAttributeBySemantic(
        content.gltfPrimitive,
        VertexAttributeSemantic.POSITION,
      ).typedArray;
      const sourceRotations = ModelUtility.getAttributeBySemantic(
        content.gltfPrimitive,
        VertexAttributeSemantic.ROTATION,
      ).typedArray;
      const sourceScales = ModelUtility.getAttributeBySemantic(
        content.gltfPrimitive,
        VertexAttributeSemantic.SCALE,
      ).typedArray;

      expect(content.positions).not.toBe(sourcePositions);
      expect(content.rotations).not.toBe(sourceRotations);
      expect(content.scales).not.toBe(sourceScales);

      const originalPosition = sourcePositions[0];
      const originalRotation = sourceRotations[0];
      const originalScale = sourceScales[0];

      content.positions[0] = originalPosition + 1.0;
      content.rotations[0] = originalRotation + 0.25;
      content.scales[0] = originalScale + 2.0;

      expect(sourcePositions[0]).toBe(originalPosition);
      expect(sourceRotations[0]).toBe(originalRotation);
      expect(sourceScales[0]).toBe(originalScale);
    });

    it("geometryByteLength returns 0 and is never NaN", async function () {
      const tileset = await addSplatTileset();
      const tile = await Cesium3DTilesTester.waitForTileContentReady(
        scene,
        tileset.root,
      );
      const content = tile.content;

      expect(content.geometryByteLength).toBe(0);
      expect(isNaN(content.geometryByteLength)).toBe(false);
    });

    it("texturesByteLength returns 0 when gaussianSplatPrimitive is undefined", async function () {
      const tileset = await addSplatTileset();
      const tile = await Cesium3DTilesTester.waitForTileContentReady(
        scene,
        tileset.root,
      );
      const content = tile.content;

      // Simulate the primitive not yet being initialized or already being destroyed
      const savedPrimitive = tileset.gaussianSplatPrimitive;
      tileset.gaussianSplatPrimitive = undefined;

      expect(content.texturesByteLength).toBe(0);

      // Restore so afterEach cleanup works correctly
      tileset.gaussianSplatPrimitive = savedPrimitive;
    });

    it("destroying a tile content does not destroy the shared gaussianSplatPrimitive", async function () {
      const tileset = await addSplatTileset();
      const tile = await Cesium3DTilesTester.waitForTileContentReady(
        scene,
        tileset.root,
      );
      const content = tile.content;
      const gaussianSplatPrimitive = tileset.gaussianSplatPrimitive;

      expect(gaussianSplatPrimitive).toBeDefined();
      expect(gaussianSplatPrimitive.isDestroyed()).toBe(false);

      // Simulate LRU cache tile eviction: destroy just this tile content.
      content.destroy();
      tile._content = undefined;

      // The shared gaussianSplatPrimitive must still be alive after a single
      // tile content is destroyed, because other tiles in the tileset still
      // rely on it.
      expect(gaussianSplatPrimitive.isDestroyed()).toBe(false);
    });
  },
  "WebGL",
);
