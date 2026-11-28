import { BoundingRectangle, Color, DeveloperError } from "@cesium/core";
import {
  ClearCommand,
  Framebuffer,
  RenderState,
  Texture,
} from "../../index.js";
import { createWebGPUContext } from "../../../../Specs/createContext.js";
import {
  expectWebGPUPixels,
  readWebGPUPixels,
} from "../../../../Specs/webgpu.js";

describe(
  "Renderer/Clear",
  function () {
    let context;

    beforeAll(async function () {
      context = await createWebGPUContext();
    });

    afterAll(function () {
      context?.destroyForSpecs();
    });

    function readClear(command, options) {
      return readWebGPUPixels(context, () => command.execute(context), options);
    }

    it("default clear", async function () {
      expectWebGPUPixels(await readClear(ClearCommand.ALL), [0, 0, 0, 255]);
    });

    it("clears to white", async function () {
      expectWebGPUPixels(await readClear(ClearCommand.ALL), [0, 0, 0, 255]);
      const command = new ClearCommand({ color: Color.WHITE });
      expectWebGPUPixels(await readClear(command), [255, 255, 255, 255]);
    });

    it("clears with a color mask", async function () {
      const command = new ClearCommand({
        color: Color.WHITE,
        renderState: RenderState.fromCache({
          colorMask: {
            red: true,
            green: false,
            blue: true,
            alpha: true,
          },
        }),
      });
      const pixels = await readWebGPUPixels(context, () => {
        ClearCommand.ALL.execute(context);
        command.execute(context);
      });
      expectWebGPUPixels(pixels, [255, 0, 255, 255]);
    });

    it("clears with scissor test", async function () {
      const background = new ClearCommand({ color: Color.WHITE });
      const foreground = new ClearCommand({ color: Color.BLACK });
      const encode = () => {
        background.execute(context);
        foreground.execute(context);
      };
      foreground.renderState = RenderState.fromCache({
        scissorTest: { enabled: true, rectangle: new BoundingRectangle() },
      });
      expectWebGPUPixels(
        await readWebGPUPixels(context, encode),
        [255, 255, 255, 255],
      );

      foreground.renderState = RenderState.fromCache({
        scissorTest: {
          enabled: true,
          rectangle: new BoundingRectangle(0, 0, 1, 1),
        },
      });
      expectWebGPUPixels(
        await readWebGPUPixels(context, encode),
        [0, 0, 0, 255],
      );
    });

    it("clears a framebuffer color attachment", async function () {
      const colorTexture = new Texture({ context, width: 1, height: 1 });
      const framebuffer = new Framebuffer({ colorTextures: [colorTexture] });
      try {
        const command = new ClearCommand({
          color: new Color(0.0, 1.0, 0.0, 1.0),
          framebuffer,
        });
        expectWebGPUPixels(
          await readClear(command, { framebuffer }),
          [0, 255, 0, 255],
        );
      } finally {
        framebuffer.destroy();
      }
    });

    it("fails to read pixels (width)", async function () {
      await expectAsync(
        readClear(ClearCommand.ALL, { width: -1 }),
      ).toBeRejectedWithError(DeveloperError);
    });

    it("fails to read pixels (height)", async function () {
      await expectAsync(
        readClear(ClearCommand.ALL, { height: -1 }),
      ).toBeRejectedWithError(DeveloperError);
    });
  },
  "WebGPU",
);
