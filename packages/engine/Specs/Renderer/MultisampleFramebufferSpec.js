import {
  Color,
  PixelDatatype,
  PixelFormat,
  WebGLConstants,
} from "@cesium/core";
import {
  ClearCommand,
  MultisampleFramebuffer,
  Texture,
  Renderbuffer,
  RenderbufferFormat,
  RenderState,
} from "../../index.js";
import { createWebGPUContext } from "../../../../Specs/createContext.js";
import {
  expectWebGPUPixels,
  readWebGPUPixels,
} from "../../../../Specs/webgpu.js";

describe(
  "Renderer/MultisampleFramebuffer",
  function () {
    let context;
    let framebuffer;

    beforeAll(async function () {
      context = await createWebGPUContext();
    });

    afterAll(function () {
      context?.destroyForSpecs();
    });

    afterEach(function () {
      framebuffer = framebuffer && framebuffer.destroy();
    });

    it("throws when missing a color attachment", function () {
      expect(function () {
        framebuffer = new MultisampleFramebuffer({
          context: context,
          width: 1,
          height: 1,
          colorTextures: [],
        });
      }).toThrowDeveloperError();
      expect(function () {
        framebuffer = new MultisampleFramebuffer({
          context: context,
          width: 1,
          height: 1,
          colorRenderbuffers: [],
        });
      }).toThrowDeveloperError();
    });

    it("throws when missing a depth-stencil attachment", function () {
      expect(function () {
        framebuffer = new MultisampleFramebuffer({
          context: context,
          width: 1,
          height: 1,
          depthStencilTexture: [],
        });
      }).toThrowDeveloperError();
      expect(function () {
        framebuffer = new MultisampleFramebuffer({
          context: context,
          width: 1,
          height: 1,
          depthStencilRenderbuffer: [],
        });
      }).toThrowDeveloperError();
    });

    function createMultisampleFramebuffer(useDepth = false) {
      const attachments = {
        context,
        width: 1,
        height: 1,
        colorTextures: [new Texture({ context, width: 1, height: 1 })],
        colorRenderbuffers: [
          new Renderbuffer({
            context,
            width: 1,
            height: 1,
            format: RenderbufferFormat.RGBA8,
            numSamples: 4,
          }),
        ],
      };
      if (useDepth) {
        attachments.depthStencilTexture = new Texture({
          context,
          width: 1,
          height: 1,
          pixelFormat: PixelFormat.DEPTH_STENCIL,
          pixelDatatype: PixelDatatype.UNSIGNED_INT_24_8,
        });
        attachments.depthStencilRenderbuffer = new Renderbuffer({
          context,
          width: 1,
          height: 1,
          format: RenderbufferFormat.DEPTH24_STENCIL8,
          numSamples: 4,
          sampled: true,
        });
      }
      return new MultisampleFramebuffer(attachments);
    }

    it("creates read and draw framebuffers", function () {
      framebuffer = createMultisampleFramebuffer(true);
      const multisampled = framebuffer.getRenderFramebuffer();
      const resolved = framebuffer.getColorFramebuffer();
      expect(multisampled.sampleCount).toBe(4);
      expect(multisampled.getColorRenderbuffer(0)).toBeDefined();
      expect(multisampled.depthStencilRenderbuffer).toBeDefined();
      expect(resolved.sampleCount).toBe(1);
      expect(resolved.getColorTexture(0)).toBeDefined();
      expect(resolved.depthStencilTexture).toBeDefined();
    });

    it("blits color attachments", async function () {
      framebuffer = createMultisampleFramebuffer();
      const draw = context.createViewportQuadCommand(
        "@fragment fn main() -> @location(0) vec4f { return vec4f(0.0, 1.0, 0.0, 1.0); }",
        { framebuffer: framebuffer.getRenderFramebuffer() },
      );
      try {
        const pixels = await readWebGPUPixels(
          context,
          () => {
            draw.execute(context);
            framebuffer.blitFramebuffers(context);
          },
          { framebuffer: framebuffer.getColorFramebuffer() },
        );
        expectWebGPUPixels(pixels, [0, 255, 0, 255]);
      } finally {
        draw.shaderProgram.destroy();
      }
    });

    it("blits depth-stencil attachments", async function () {
      framebuffer = createMultisampleFramebuffer(true);
      const multisampled = framebuffer.getRenderFramebuffer();
      const resolved = framebuffer.getColorFramebuffer();
      const clear = new ClearCommand({
        color: Color.BLACK,
        depth: 1,
        stencil: 0,
        framebuffer: multisampled,
      });
      const draw = context.createViewportQuadCommand(
        `
        struct Output {
          @location(0) color: vec4f,
          @builtin(frag_depth) depth: f32,
        }
        @fragment fn main() -> Output { return Output(vec4f(0.0, 1.0, 0.0, 1.0), 0.5); }
        `,
        {
          framebuffer: multisampled,
          renderState: RenderState.fromCache({
            depthTest: { enabled: true },
            stencilTest: {
              enabled: true,
              reference: 0xa5,
              frontOperation: { zPass: WebGLConstants.REPLACE },
              backOperation: { zPass: WebGLConstants.REPLACE },
            },
          }),
        },
      );
      const readDepth = context.createViewportQuadCommand(
        `
        @group(0) @binding(0) var depthTexture: texture_depth_2d;
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(vec3f(textureLoad(depthTexture, vec2i(0), 0)), 1.0);
        }
        `,
        {
          textureBindings: ["depthTexture"],
          uniformMap: { depthTexture: () => resolved.depthStencilTexture },
        },
      );
      const testStencil = context.createViewportQuadCommand(
        "@fragment fn main() -> @location(0) vec4f { return vec4f(0.0, 0.0, 1.0, 1.0); }",
        { framebuffer: resolved },
      );
      try {
        const pixels = await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
          clear.execute(context);
          draw.execute(context);
          framebuffer.blitFramebuffers(context, true);
          readDepth.execute(context);
        });
        expectWebGPUPixels(pixels, [128, 128, 128, 255], 1);
        testStencil.renderState = RenderState.fromCache({
          stencilTest: {
            enabled: true,
            frontFunction: WebGLConstants.EQUAL,
            backFunction: WebGLConstants.EQUAL,
            reference: 0xa5,
          },
        });
        const stencilPixels = await readWebGPUPixels(
          context,
          () => testStencil.execute(context),
          { framebuffer: resolved },
        );
        expectWebGPUPixels(stencilPixels, [0, 0, 255, 255]);

        testStencil.renderState = RenderState.fromCache({
          stencilTest: {
            enabled: true,
            frontFunction: WebGLConstants.EQUAL,
            backFunction: WebGLConstants.EQUAL,
            reference: 0x80,
          },
        });
        const maskedPixels = await readWebGPUPixels(
          context,
          () => {
            framebuffer.blitFramebuffers(context, true, 0x80);
            new ClearCommand({
              color: Color.BLACK,
              framebuffer: resolved,
            }).execute(context);
            testStencil.execute(context);
          },
          { framebuffer: resolved },
        );
        expectWebGPUPixels(maskedPixels, [0, 0, 255, 255]);
      } finally {
        draw.shaderProgram.destroy();
        readDepth.shaderProgram.destroy();
        testStencil.shaderProgram.destroy();
      }
    });

    it("destroys", function () {
      const f = createMultisampleFramebuffer();
      expect(f.isDestroyed()).toEqual(false);
      f.destroy();
      expect(f.isDestroyed()).toEqual(true);
    });

    it("fails to destroy", function () {
      const f = createMultisampleFramebuffer();
      f.destroy();

      expect(function () {
        f.destroy();
      }).toThrowDeveloperError();
    });

    it("throws when there are no attachments", function () {
      expect(function () {
        return new MultisampleFramebuffer();
      }).toThrowDeveloperError();
    });

    it("throws when there is no width or height", function () {
      expect(function () {
        return new MultisampleFramebuffer({
          context: context,
          height: 1,
        });
      }).toThrowDeveloperError();
      expect(function () {
        return new MultisampleFramebuffer({
          context: context,
          width: 1,
        });
      }).toThrowDeveloperError();
    });
  },
  "WebGL",
);
