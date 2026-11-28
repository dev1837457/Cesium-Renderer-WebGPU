import { BoundingRectangle, Color } from "@cesium/core";
import { Resource, Texture, Material, ViewportQuad } from "../../index.js";
import createCanvas from "../../../../Specs/createCanvas.js";
import { createWebGPUScene } from "../../../../Specs/createScene.js";
import {
  expectWebGPUPixels,
  readWebGPUScenePixels,
} from "../../../../Specs/webgpu.js";

describe(
  "Scene/ViewportQuad",
  function () {
    let scene;
    let viewportQuad;
    let testImage;

    beforeAll(async function () {
      scene = await createWebGPUScene({ canvas: createCanvas(4, 4) });
      return Resource.fetchImage("./Data/Images/Red16x16.png").then(
        function (image) {
          testImage = image;
        },
      );
    });

    afterAll(function () {
      scene?.destroyForSpecs();
    });

    beforeEach(function () {
      viewportQuad = new ViewportQuad();
      viewportQuad.rectangle = new BoundingRectangle(0, 0, 2, 2);
    });

    afterEach(function () {
      scene?.primitives.removeAll();
    });

    it("constructs with a rectangle", function () {
      const rectangle = new BoundingRectangle(1.0, 2.0, 3.0, 4.0);
      const quad = new ViewportQuad(rectangle);
      expect(quad.rectangle).toEqual(rectangle);
    });

    it("constructs with a material", function () {
      const material = Material.fromType(Material.StripeType);
      const quad = new ViewportQuad(undefined, material);
      expect(quad.material.type).toEqual(material.type);
    });

    it("gets the default color", function () {
      expect(viewportQuad.material.uniforms.color).toEqual(
        new Color(1.0, 1.0, 1.0, 1.0),
      );
    });

    it("throws when rendered without a rectangle", function () {
      viewportQuad.rectangle = undefined;
      scene.primitives.add(viewportQuad);

      expect(function () {
        scene.renderForSpecs();
      }).toThrowDeveloperError();
    });

    it("throws when rendered without a material", function () {
      viewportQuad.material = undefined;
      scene.primitives.add(viewportQuad);

      expect(function () {
        scene.renderForSpecs();
      }).toThrowDeveloperError();
    });

    const lowerLeftPixel = { width: 1, height: 1 };

    it("does not render when show is false", async function () {
      viewportQuad.show = false;
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene, lowerLeftPixel),
        [0, 0, 0, 255],
      );
      scene.primitives.add(viewportQuad);
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene, lowerLeftPixel),
        [0, 0, 0, 255],
      );
    });

    it("renders material", async function () {
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene, lowerLeftPixel),
        [0, 0, 0, 255],
      );
      scene.primitives.add(viewportQuad);
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene, lowerLeftPixel),
        [255, 255, 255, 255],
      );
    });

    it("renders user created texture", async function () {
      const texture = new Texture({
        context: scene.context,
        source: testImage,
      });

      viewportQuad.material = Material.fromType(Material.ImageType);
      viewportQuad.material.uniforms.image = texture;

      expectWebGPUPixels(
        await readWebGPUScenePixels(scene, lowerLeftPixel),
        [0, 0, 0, 255],
      );
      scene.primitives.add(viewportQuad);
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene, lowerLeftPixel),
        [255, 0, 0, 255],
      );
    });

    it("renders and updates a stripe material", async function () {
      viewportQuad.rectangle = new BoundingRectangle(0, 0, 4, 4);
      viewportQuad.material = Material.fromType(Material.StripeType, {
        evenColor: Color.RED,
        oddColor: Color.BLUE,
        repeat: 2,
      });
      scene.primitives.add(viewportQuad);
      const upperLeftPixel = { x: 0, y: 3, width: 1, height: 1 };

      expectWebGPUPixels(
        await readWebGPUScenePixels(scene, lowerLeftPixel),
        [255, 0, 0, 255],
      );
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene, upperLeftPixel),
        [0, 0, 255, 255],
      );

      viewportQuad.material.uniforms.evenColor = Color.GREEN;
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene, lowerLeftPixel),
        [0, 128, 0, 255],
      );
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene, upperLeftPixel),
        [0, 0, 255, 255],
      );
    });

    it("updates rectangle", function () {
      const otherRectangle = new BoundingRectangle(0, 0, 4, 4);

      scene.primitives.add(viewportQuad);
      scene.renderForSpecs();

      viewportQuad.rectangle = otherRectangle;
      scene.renderForSpecs();
      expect(scene.frameState.commandList[0].renderState.viewport).toEqual(
        otherRectangle,
      );
    });

    it("isDestroyed", function () {
      const boundRectangle = new BoundingRectangle(0, 0, 10, 10);
      const vq = new ViewportQuad(boundRectangle);

      expect(vq.isDestroyed()).toEqual(false);
      vq.destroy();
      expect(vq.isDestroyed()).toEqual(true);
    });
  },
  "WebGPU",
);
