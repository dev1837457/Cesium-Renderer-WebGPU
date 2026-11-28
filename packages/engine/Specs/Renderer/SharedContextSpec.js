import { Color } from "@cesium/core";
import SharedContext from "../../Source/Renderer/SharedContext.js";
import ClearCommand from "../../Source/Renderer/ClearCommand.js";
import {
  expectWebGPUPixels,
  readWebGPUPixels,
  requireWebGPU,
} from "../../../../Specs/webgpu.js";

describe(
  "Renderer/SharedContext",
  function () {
    let sharedContext;

    function createCanvas(width = 1, height = 1) {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      return canvas;
    }

    beforeAll(requireWebGPU);

    beforeEach(async function () {
      sharedContext = await SharedContext.create();
    });

    afterEach(function () {
      if (sharedContext && !sharedContext.isDestroyed()) {
        sharedContext.destroy();
      }
    });

    describe("scene context", function () {
      it("shares the device between scene contexts", function () {
        const first = sharedContext.createSceneContext(createCanvas());
        const second = sharedContext.createSceneContext(createCanvas());
        expect(first.device).toBe(second.device);
        expect(first.id).not.toEqual(second.id);
        expect(first.uniformState).not.toBe(second.uniformState);
      });

      it("canvas returns scene canvas", function () {
        const canvas = createCanvas();
        const context = sharedContext.createSceneContext(canvas);
        expect(context.canvas).toBe(canvas);
      });

      it("throws if attempting to create multiple scene contexts for same canvas", function () {
        const canvas = createCanvas();
        sharedContext.createSceneContext(canvas);
        expect(() =>
          sharedContext.createSceneContext(canvas),
        ).toThrowDeveloperError();
      });

      it("throws when a canvas already has a different context type", function () {
        const canvas = createCanvas();
        expect(canvas.getContext("2d")).not.toBeNull();
        expect(() =>
          sharedContext.createSceneContext(canvas),
        ).toThrowDeveloperError();
      });

      it("obtains drawing buffer width and height from the scene canvas", function () {
        const canvas = createCanvas(5, 10);
        const context = sharedContext.createSceneContext(canvas);
        expect(context.drawingBufferWidth).toEqual(5);
        expect(context.drawingBufferHeight).toEqual(10);
      });

      it("resizes one scene canvas independently of another", async function () {
        const firstCanvas = createCanvas(2, 3);
        const first = sharedContext.createSceneContext(firstCanvas);
        const second = sharedContext.createSceneContext(createCanvas(3, 2));
        firstCanvas.width = 5;
        firstCanvas.height = 7;
        const red = new ClearCommand({ color: Color.RED });
        const green = new ClearCommand({ color: Color.LIME });
        const redPixels = await readWebGPUPixels(
          first,
          () => red.execute(first),
          {
            x: 4,
            y: 6,
            width: 1,
            height: 1,
          },
        );
        const greenPixels = await readWebGPUPixels(
          second,
          () => green.execute(second),
          {
            x: 2,
            y: 1,
            width: 1,
            height: 1,
          },
        );
        expectWebGPUPixels(redPixels, [255, 0, 0, 255]);
        expectWebGPUPixels(greenPixels, [0, 255, 0, 255]);
        expect(second.drawingBufferWidth).toEqual(3);
        expect(second.drawingBufferHeight).toEqual(2);
      });
    });

    it("destroys the shared device after all scene contexts are destroyed", async function () {
      const first = sharedContext.createSceneContext(createCanvas());
      const second = sharedContext.createSceneContext(createCanvas());
      const lost = first.device.lost;

      first.destroy();
      expect(first.isDestroyed()).toBe(true);
      expect(sharedContext.isDestroyed()).toBe(false);

      second.destroy();
      expect(sharedContext.isDestroyed()).toBe(true);
      expect((await lost).reason).toBe("destroyed");
    });

    it("keeps the shared context after the last scene context when autoDestroy is false", async function () {
      const owner = sharedContext.createSceneContext(createCanvas());
      const shared = await SharedContext.create({
        autoDestroy: false,
        device: owner.device,
      });
      try {
        const context = shared.createSceneContext(createCanvas());
        expect(context.device).toBe(owner.device);
        context.destroy();
        expect(context.isDestroyed()).toBe(true);
        expect(shared.isDestroyed()).toBe(false);
      } finally {
        shared.destroy();
      }
      const white = new ClearCommand({ color: Color.WHITE });
      const pixels = await readWebGPUPixels(owner, () => white.execute(owner));
      expectWebGPUPixels(pixels, [255, 255, 255, 255]);
    });
  },
  "WebGL",
);
