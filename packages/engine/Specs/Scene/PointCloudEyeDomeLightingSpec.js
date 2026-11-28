import {
  Cartesian3,
  HeadingPitchRange,
  Math as CesiumMath,
  PerspectiveFrustum,
} from "@cesium/core";
import { Cesium3DTileStyle, PointCloudEyeDomeLighting } from "../../index.js";
import Cesium3DTilesTester from "../../../../Specs/Cesium3DTilesTester.js";
import createCanvas from "../../../../Specs/createCanvas.js";
import { createWebGPUScene } from "../../../../Specs/createScene.js";
import { readWebGPUScenePixels } from "../../../../Specs/webgpu.js";

describe(
  "Scene/PointCloudEyeDomeLighting",
  function () {
    let scene;
    const centerLongitude = -1.31968;
    const centerLatitude = 0.698874;

    const pointCloudNoColorUrl =
      "./Data/Cesium3DTiles/PointCloud/PointCloudNoColor/tileset.json";

    function setCamera(longitude, latitude) {
      // Point the camera to the center of the tile
      const center = Cartesian3.fromRadians(longitude, latitude, 5.0);
      scene.camera.lookAt(center, new HeadingPitchRange(0.0, -1.57, 5.0));
    }

    beforeAll(async function () {
      scene = await createWebGPUScene({ canvas: createCanvas(64, 64) });
    });

    afterAll(function () {
      scene?.destroyForSpecs();
    });

    beforeEach(function () {
      const camera = scene.camera;
      camera.frustum = new PerspectiveFrustum();
      camera.frustum.aspectRatio =
        scene.drawingBufferWidth / scene.drawingBufferHeight;
      camera.frustum.fov = CesiumMath.toRadians(60.0);

      setCamera(centerLongitude, centerLatitude);
    });

    afterEach(function () {
      scene.primitives.removeAll();
    });

    it("adds a clear command and a post-processing draw call", function () {
      if (!PointCloudEyeDomeLighting.isSupported(scene.frameState.context)) {
        return;
      }

      return Cesium3DTilesTester.loadTileset(scene, pointCloudNoColorUrl).then(
        async function (tileset) {
          tileset.pointCloudShading.eyeDomeLighting = true;

          expect(PointCloudEyeDomeLighting.isSupported(scene.context)).toBe(
            true,
          );
          const original = await readWebGPUScenePixels(scene);
          const originalLength = scene.frameState.commandList.length;

          tileset.pointCloudShading.attenuation = true;
          const shaded = await readWebGPUScenePixels(scene);
          const newLength = scene.frameState.commandList.length;
          expect(newLength).toEqual(originalLength + 2);
          const countVisible = (pixels) => {
            let count = 0;
            for (let i = 0; i < pixels.length; i += 4) {
              count += Number(pixels[i] > 0);
            }
            return count;
          };
          expect(countVisible(original)).toBeGreaterThan(0);
          expect(countVisible(shaded)).toBeGreaterThan(countVisible(original));
        },
      );
    });

    it("does not change commands for pick calls", function () {
      if (!PointCloudEyeDomeLighting.isSupported(scene.frameState.context)) {
        return;
      }

      return Cesium3DTilesTester.loadTileset(scene, pointCloudNoColorUrl).then(
        async function (tileset) {
          tileset.pointCloudShading.eyeDomeLighting = true;

          await scene.pickForSpecs();
          const originalLength = scene.frameState.commandList.length;

          tileset.pointCloudShading.attenuation = true;
          await scene.pickForSpecs();
          const newLength = scene.frameState.commandList.length;
          expect(newLength).toEqual(originalLength);
        },
      );
    });

    it("works when point cloud shader changes", function () {
      if (!PointCloudEyeDomeLighting.isSupported(scene.frameState.context)) {
        return;
      }

      return Cesium3DTilesTester.loadTileset(scene, pointCloudNoColorUrl).then(
        function (tileset) {
          tileset.pointCloudShading.attenuation = true;
          tileset.pointCloudShading.eyeDomeLighting = true;

          scene.renderForSpecs();

          tileset.pointCloudShading.eyeDomeLighting = false;

          scene.renderForSpecs();

          tileset.style = new Cesium3DTileStyle({
            color: "color('red')",
          });

          scene.renderForSpecs();

          // Forces destroyed shaders to be released
          scene.context.shaderCache.destroyReleasedShaderPrograms();

          tileset.pointCloudShading.eyeDomeLighting = true;

          scene.renderForSpecs();

          expect(scene.frameState.commandList.length).toBe(3);
        },
      );
    });
  },
  "WebGL",
);
