import {
  Color,
  PixelDatatype,
  PixelFormat,
  WebGLConstants,
} from "@cesium/core";
import {
  ClearCommand,
  ContextLimits,
  CubeMap,
  Framebuffer,
  Renderbuffer,
  RenderbufferFormat,
  RenderState,
  Texture,
} from "../../index.js";
import { createWebGPUContext } from "../../../../Specs/createContext.js";
import {
  expectWebGPUPixels,
  readWebGPUPixels,
} from "../../../../Specs/webgpu.js";

describe(
  "Renderer/Framebuffer",
  function () {
    let context;
    let sp;
    let framebuffer;

    beforeAll(async function () {
      context = await createWebGPUContext();
    });

    afterAll(function () {
      context?.destroyForSpecs();
    });

    afterEach(function () {
      sp = sp && sp.destroy();
      framebuffer = framebuffer && framebuffer.destroy();
    });

    it("keeps the current frame intact when constructing a framebuffer", async function () {
      const pixels = await readWebGPUPixels(context, () => {
        new ClearCommand({ color: Color.RED }).execute(context);
        framebuffer = new Framebuffer({
          colorTextures: [new Texture({ context, width: 1, height: 1 })],
        });
      });
      expectWebGPUPixels(pixels, [255, 0, 0, 255]);
    });

    it("renders through the same framebuffer after its texture gains mipmaps", async function () {
      const texture = new Texture({ context, width: 4, height: 4 });
      framebuffer = new Framebuffer({ context, colorTextures: [texture] });
      const options = { framebuffer, width: 1, height: 1 };
      const red = await readWebGPUPixels(
        context,
        () => {
          new ClearCommand({ framebuffer, color: Color.RED }).execute(context);
        },
        options,
      );
      expectWebGPUPixels(red, [255, 0, 0, 255]);

      texture.generateMipmap();
      const green = await readWebGPUPixels(
        context,
        () => {
          new ClearCommand({ framebuffer, color: Color.LIME }).execute(context);
        },
        options,
      );
      expectWebGPUPixels(green, [0, 255, 0, 255]);
    });

    it("has a color texture attachment", function () {
      framebuffer = new Framebuffer({
        context: context,
        colorTextures: [
          new Texture({
            context: context,
            width: 1,
            height: 1,
          }),
        ],
      });
      expect(framebuffer.getColorTexture(0)).toBeDefined();
    });

    it("has a color renderbuffer attachment", function () {
      framebuffer = new Framebuffer({
        context: context,
        colorRenderbuffers: [
          new Renderbuffer({
            context: context,
            format: RenderbufferFormat.RGBA4,
          }),
        ],
      });
      expect(framebuffer.getColorRenderbuffer(0)).toBeDefined();
    });

    it("has a depth texture attachment", function () {
      if (context.depthTexture) {
        framebuffer = new Framebuffer({
          context: context,
          depthTexture: new Texture({
            context: context,
            width: 1,
            height: 1,
            pixelFormat: PixelFormat.DEPTH_COMPONENT,
            pixelDatatype: PixelDatatype.UNSIGNED_SHORT,
          }),
        });
        expect(framebuffer.depthTexture).toBeDefined();
      }
    });

    it("has a depth renderbuffer attachment", function () {
      framebuffer = new Framebuffer({
        context: context,
        depthRenderbuffer: new Renderbuffer({
          context: context,
          format: RenderbufferFormat.DEPTH_COMPONENT16,
        }),
      });
      expect(framebuffer.depthRenderbuffer).toBeDefined();
    });

    it("has a stencil renderbuffer attachment", function () {
      framebuffer = new Framebuffer({
        context: context,
        stencilRenderbuffer: new Renderbuffer({
          context: context,
          format: RenderbufferFormat.STENCIL_INDEX8,
        }),
      });
      expect(framebuffer.stencilRenderbuffer).toBeDefined();
    });

    it("has a depth-stencil texture attachment", function () {
      if (context.depthTexture) {
        framebuffer = new Framebuffer({
          context: context,
          depthStencilTexture: new Texture({
            context: context,
            width: 1,
            height: 1,
            pixelFormat: PixelFormat.DEPTH_STENCIL,
            pixelDatatype: PixelDatatype.UNSIGNED_INT_24_8,
          }),
        });
        expect(framebuffer.depthStencilTexture).toBeDefined();
      }
    });

    it("has a depth-stencil renderbuffer attachment", function () {
      framebuffer = new Framebuffer({
        context: context,
        depthStencilRenderbuffer: new Renderbuffer({
          context: context,
          format: RenderbufferFormat.DEPTH_STENCIL,
        }),
      });
      expect(framebuffer.depthStencilRenderbuffer).toBeDefined();
    });

    it("has a depth attachment", function () {
      const colorOnly = new Framebuffer({
        colorTextures: [new Texture({ context, width: 1, height: 1 })],
      });
      expect(colorOnly.hasDepthAttachment).toEqual(false);
      colorOnly.destroy();

      framebuffer = new Framebuffer({
        depthRenderbuffer: new Renderbuffer({
          context,
          format: RenderbufferFormat.DEPTH_COMPONENT16,
        }),
      });
      expect(framebuffer.hasDepthAttachment).toEqual(true);
    });

    it("clears a color attachment", async function () {
      const colorTexture = new Texture({ context, width: 1, height: 1 });
      framebuffer = new Framebuffer({ colorTextures: [colorTexture] });
      const clear = new ClearCommand({ color: Color.LIME, framebuffer });
      const command = context.createViewportQuadCommand(
        `
        @group(0) @binding(0) var image: texture_2d<f32>;
        @fragment fn main() -> @location(0) vec4f {
          return textureLoad(image, vec2i(0), 0);
        }`,
        {
          textureBindings: ["colorTexture"],
          uniformMap: { colorTexture: () => colorTexture },
        },
      );
      sp = command.shaderProgram;
      const defaultPixels = await readWebGPUPixels(context, () => {
        ClearCommand.ALL.execute(context);
        clear.execute(context);
      });
      expectWebGPUPixels(defaultPixels, [0, 0, 0, 255]);
      const pixels = await readWebGPUPixels(context, () =>
        command.execute(context),
      );
      expectWebGPUPixels(pixels, [0, 255, 0, 255]);
    });

    it("clears a cube map face color attachment", async function () {
      const cubeMap = new CubeMap({ context, width: 1, height: 1 });
      try {
        framebuffer = new Framebuffer({
          colorTextures: [cubeMap.positiveX],
          destroyAttachments: false,
        });
        const clear = new ClearCommand({ color: Color.LIME, framebuffer });
        const command = context.createViewportQuadCommand(
          `
          @group(0) @binding(0) var cube: texture_cube<f32>;
          @group(0) @binding(1) var cubeSampler: sampler;
          @fragment fn main() -> @location(0) vec4f {
            return textureSample(cube, cubeSampler, vec3f(1.0, 0.0, 0.0));
          }`,
          {
            textureBindings: [{ texture: "cubeMap", sampler: true }],
            uniformMap: { cubeMap: () => cubeMap },
          },
        );
        sp = command.shaderProgram;
        const defaultPixels = await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
          clear.execute(context);
        });
        expectWebGPUPixels(defaultPixels, [0, 0, 0, 255]);
        const pixels = await readWebGPUPixels(context, () =>
          command.execute(context),
        );
        expectWebGPUPixels(pixels, [0, 255, 0, 255]);
      } finally {
        cubeMap.destroy();
      }
    });

    async function renderColorTexture(pixelDatatype, color, expectedColor) {
      framebuffer = new Framebuffer({
        colorTextures: [
          new Texture({ context, width: 1, height: 1, pixelDatatype }),
        ],
      });
      const values = [color.red, color.green, color.blue, color.alpha].join(
        ", ",
      );
      const command = context.createViewportQuadCommand(
        `@fragment fn main() -> @location(0) vec4f { return vec4f(${values}); }`,
        { framebuffer },
      );
      sp = command.shaderProgram;
      const pixels = await readWebGPUPixels(
        context,
        () => command.execute(context),
        { framebuffer },
      );
      expectWebGPUPixels(pixels, expectedColor);
    }

    it("draws to a color attachment", async function () {
      await renderColorTexture(
        PixelDatatype.UNSIGNED_BYTE,
        new Color(0, 1, 0, 1),
        [0, 255, 0, 255],
      );
    });

    it("draws to a floating-point color attachment", async function () {
      await renderColorTexture(
        PixelDatatype.FLOAT,
        new Color(0.5, 1.5, 2.0, 1.0),
        [0.5, 1.5, 2.0, 1.0],
      );
    });

    it("draws to a half floating-point color attachment", async function () {
      await renderColorTexture(
        PixelDatatype.HALF_FLOAT,
        new Color(0.5, 1.5, 2.0, 1.0),
        [14336, 15872, 16384, 15360],
      );
    });

    async function renderDepthAttachment(
      attachmentName,
      pixelFormat,
      pixelDatatype,
    ) {
      const depthTexture = new Texture({
        context,
        width: 1,
        height: 1,
        pixelFormat,
        pixelDatatype,
      });
      framebuffer = new Framebuffer({
        colorTextures: [new Texture({ context, width: 1, height: 1 })],
        [attachmentName]: depthTexture,
      });
      const clear = new ClearCommand({ framebuffer, depth: 1.0 });
      const draw = context.createViewportQuadCommand(
        `
        struct Output {
          @location(0) color: vec4f,
          @builtin(frag_depth) depth: f32,
        }
        @fragment fn main() -> Output {
          return Output(vec4f(0.0, 1.0, 0.0, 1.0), 0.5);
        }`,
        {
          framebuffer,
          renderState: RenderState.fromCache({ depthTest: { enabled: true } }),
        },
      );
      sp = draw.shaderProgram;
      const sample = context.createViewportQuadCommand(
        `
        @group(0) @binding(0) var depth: texture_depth_2d;
        @fragment fn main() -> @location(0) vec4f {
          let value = textureLoad(depth, vec2i(0), 0);
          return vec4f(vec3f(value), 1.0);
        }`,
        {
          textureBindings: ["depthTexture"],
          uniformMap: { depthTexture: () => depthTexture },
        },
      );
      try {
        const defaultPixels = await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
          clear.execute(context);
          draw.execute(context);
        });
        expectWebGPUPixels(defaultPixels, [0, 0, 0, 255]);
        const pixels = await readWebGPUPixels(context, () =>
          sample.execute(context),
        );
        expectWebGPUPixels(pixels, [128, 128, 128, 255], 1);
      } finally {
        sample.shaderProgram.destroy();
      }
    }

    it("draws to a depth texture attachment", async function () {
      await renderDepthAttachment(
        "depthTexture",
        PixelFormat.DEPTH_COMPONENT,
        PixelDatatype.UNSIGNED_SHORT,
      );
    });

    it("draws to a depth-stencil texture attachment", async function () {
      await renderDepthAttachment(
        "depthStencilTexture",
        PixelFormat.DEPTH_STENCIL,
        PixelDatatype.UNSIGNED_INT_24_8,
      );
    });

    it("draws with a depth attachment", async function () {
      framebuffer = new Framebuffer({
        colorTextures: [new Texture({ context, width: 1, height: 1 })],
        depthRenderbuffer: new Renderbuffer({
          context,
          format: RenderbufferFormat.DEPTH_COMPONENT16,
          width: 1,
          height: 1,
        }),
      });
      const clear = new ClearCommand({
        framebuffer,
        color: Color.TRANSPARENT,
        depth: 1,
      });
      const options = { framebuffer };
      expectWebGPUPixels(
        await readWebGPUPixels(context, () => clear.execute(context), options),
        [0, 0, 0, 0],
      );

      const command = context.createViewportQuadCommand(
        "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
        { framebuffer },
      );
      sp = command.shaderProgram;
      command.renderState = RenderState.fromCache({
        depthTest: { enabled: true, func: WebGLConstants.NEVER },
      });
      expectWebGPUPixels(
        await readWebGPUPixels(
          context,
          () => command.execute(context),
          options,
        ),
        [0, 0, 0, 0],
      );

      command.renderState = RenderState.fromCache({
        depthTest: { enabled: true, func: WebGLConstants.ALWAYS },
      });
      expectWebGPUPixels(
        await readWebGPUPixels(
          context,
          () => command.execute(context),
          options,
        ),
        [255, 255, 255, 255],
      );
    });

    it("draws with multiple render targets", async function () {
      const first = new Texture({ context, width: 1, height: 1 });
      const second = new Texture({ context, width: 1, height: 1 });
      framebuffer = new Framebuffer({ colorTextures: [first, second] });

      const draw = context.createViewportQuadCommand(
        `
        struct Output {
          @location(0) first: vec4f,
          @location(1) second: vec4f,
        }
        @fragment fn main() -> Output {
          return Output(vec4f(1.0, 0.0, 0.0, 1.0), vec4f(0.0, 1.0, 0.0, 1.0));
        }
        `,
        { framebuffer },
      );
      sp = draw.shaderProgram;
      const combine = context.createViewportQuadCommand(
        `
        @group(0) @binding(0) var firstTexture: texture_2d<f32>;
        @group(0) @binding(1) var secondTexture: texture_2d<f32>;
        @fragment fn main() -> @location(0) vec4f {
          return textureLoad(firstTexture, vec2i(0), 0) + textureLoad(secondTexture, vec2i(0), 0);
        }
        `,
        {
          textureBindings: ["firstTexture", "secondTexture"],
          uniformMap: {
            firstTexture: () => first,
            secondTexture: () => second,
          },
        },
      );
      try {
        const canvas = await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
          draw.execute(context);
        });
        expectWebGPUPixels(canvas, [0, 0, 0, 255]);
        expectWebGPUPixels(
          await context.readPixels({ framebuffer, colorAttachment: 0 }),
          [255, 0, 0, 255],
        );
        expectWebGPUPixels(
          await context.readPixels({ framebuffer, colorAttachment: 1 }),
          [0, 255, 0, 255],
        );
        expectWebGPUPixels(
          await readWebGPUPixels(context, () => combine.execute(context)),
          [255, 255, 0, 255],
        );
        const clear = new ClearCommand({
          color: Color.TRANSPARENT,
          framebuffer,
        });
        const cleared = await readWebGPUPixels(context, () => {
          clear.execute(context);
          combine.execute(context);
        });
        expectWebGPUPixels(cleared, [0, 0, 0, 255]);
      } finally {
        combine.shaderProgram.destroy();
      }
    });

    it("preserves unsigned integer color attachments through readback", async function () {
      const texture = new Texture({
        context,
        width: 1,
        height: 1,
        pixelFormat: PixelFormat.RGBA_INTEGER,
        pixelDatatype: PixelDatatype.UNSIGNED_INT,
      });
      framebuffer = new Framebuffer({ colorTextures: [texture] });
      const draw = context.createViewportQuadCommand(
        "@fragment fn main() -> @location(0) vec4u { return vec4u(0u, 65535u, 16777217u, 4294967295u); }",
        { framebuffer },
      );
      sp = draw.shaderProgram;
      const pixels = await readWebGPUPixels(
        context,
        () => draw.execute(context),
        { framebuffer },
      );
      expect(pixels).toEqual(new Uint32Array([0, 65535, 16777217, 4294967295]));
    });

    it("gets the status of a complete framebuffer", function () {
      framebuffer = new Framebuffer({
        context: context,
        colorTextures: [
          new Texture({
            context: context,
            width: 1,
            height: 1,
          }),
        ],
        depthRenderbuffer: new Renderbuffer({
          context: context,
          format: RenderbufferFormat.DEPTH_COMPONENT16,
          width: 1,
          height: 1,
        }),
      });
      expect(framebuffer.status).toEqual(WebGLConstants.FRAMEBUFFER_COMPLETE);
    });

    it("rejects attachments with different dimensions", function () {
      const colorTexture = new Texture({ context, width: 1, height: 1 });
      const depthRenderbuffer = new Renderbuffer({
        context,
        format: RenderbufferFormat.DEPTH_COMPONENT16,
        width: 2,
        height: 2,
      });
      try {
        expect(
          () =>
            new Framebuffer({
              colorTextures: [colorTexture],
              depthRenderbuffer,
            }),
        ).toThrowDeveloperError();
      } finally {
        colorTexture.destroy();
        depthRenderbuffer.destroy();
      }
    });

    it("destroys", function () {
      const f = new Framebuffer({
        colorTextures: [new Texture({ context, width: 1, height: 1 })],
      });
      expect(f.isDestroyed()).toEqual(false);
      f.destroy();
      expect(f.isDestroyed()).toEqual(true);
    });

    it("throws when created with color texture and color renderbuffer attachments", function () {
      expect(function () {
        framebuffer = new Framebuffer({
          context: context,
          colorTextures: "not undefined",
          colorRenderbuffers: "not undefined",
        });
      }).toThrowDeveloperError();
    });

    it("throws when created with depth texture and depth renderbuffer attachments", function () {
      expect(function () {
        framebuffer = new Framebuffer({
          context: context,
          depthTexture: "not undefined",
          depthRenderbuffer: "not undefined",
        });
      }).toThrowDeveloperError();
    });

    it("throws when created with depth-stencil texture and depth-stencil renderbuffer attachments", function () {
      expect(function () {
        framebuffer = new Framebuffer({
          context: context,
          depthStencilTexture: "not undefined",
          depthStencilRenderbuffer: "not undefined",
        });
      }).toThrowDeveloperError();
    });

    it("throws when created with depth and depth-stencil attachments", function () {
      expect(function () {
        framebuffer = new Framebuffer({
          context: context,
          depthRenderbuffer: "not undefined",
          depthStencilRenderbuffer: "not undefined",
        });
      }).toThrowDeveloperError();
    });

    it("throws when created with stencil and depth-stencil attachments", function () {
      expect(function () {
        framebuffer = new Framebuffer({
          context: context,
          stencilRenderbuffer: "not undefined",
          depthStencilRenderbuffer: "not undefined",
        });
      }).toThrowDeveloperError();
    });

    it("throws when created with depth and stencil attachments", function () {
      expect(function () {
        framebuffer = new Framebuffer({
          context: context,
          depthRenderbuffer: "not undefined",
          stencilRenderbuffer: "not undefined",
        });
      }).toThrowDeveloperError();
    });

    it("throws when created with a color texture with a non-color pixel format", function () {
      if (context.depthTexture) {
        expect(function () {
          framebuffer = new Framebuffer({
            context: context,
            colorTextures: [
              new Texture({
                context: context,
                width: 1,
                height: 1,
                pixelFormat: PixelFormat.DEPTH_COMPONENT,
                pixelDatatype: PixelDatatype.UNSIGNED_SHORT,
              }),
            ],
          });
        }).toThrowDeveloperError();
      }
    });

    it("throws when created with a depth texture without a DEPTH_COMPONENT pixel format", function () {
      expect(function () {
        framebuffer = new Framebuffer({
          context: context,
          depthTexture: new Texture({
            context: context,
            width: 1,
            height: 1,
          }),
        });
      }).toThrowDeveloperError();
    });

    it("throws when created with a depth-stencil texture without a DEPTH_STENCIL pixel format", function () {
      expect(function () {
        framebuffer = new Framebuffer({
          context: context,
          depthStencilTexture: new Texture({
            context: context,
            width: 1,
            height: 1,
          }),
        });
      }).toThrowDeveloperError();
    });

    it("throws when the depth test is enabled without an appropriate attachment", function () {
      framebuffer = new Framebuffer({
        colorTextures: [new Texture({ context, width: 1, height: 1 })],
      });
      const command = context.createViewportQuadCommand(
        "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
        {
          framebuffer,
          renderState: RenderState.fromCache({ depthTest: { enabled: true } }),
        },
      );
      sp = command.shaderProgram;
      expect(() => command.execute(context)).toThrowDeveloperError();
    });

    it("throws when the number of color texture exceeds the number color attachments supported", function () {
      expect(function () {
        return new Framebuffer({
          context: context,
          colorTextures: new Array(ContextLimits.maximumColorAttachments + 1),
        });
      }).toThrowDeveloperError();
    });

    it("throws when the number of color renderbuffers exceeds the number color attachments supported", function () {
      expect(function () {
        return new Framebuffer({
          context: context,
          colorRenderbuffers: new Array(
            ContextLimits.maximumColorAttachments + 1,
          ),
        });
      }).toThrowDeveloperError();
    });

    it("throws when the index to getColorTexture is out of bounds", function () {
      framebuffer = new Framebuffer({
        colorTextures: [new Texture({ context, width: 1, height: 1 })],
      });
      expect(function () {
        framebuffer.getColorTexture();
      }).toThrowDeveloperError();

      expect(function () {
        framebuffer.getColorTexture(-1);
      }).toThrowDeveloperError();

      expect(function () {
        framebuffer.getColorTexture(ContextLimits.maximumColorAttachments + 1);
      }).toThrowDeveloperError();
    });

    it("throws when the index to getColorRenderbuffer is out of bounds", function () {
      framebuffer = new Framebuffer({
        colorTextures: [new Texture({ context, width: 1, height: 1 })],
      });
      expect(function () {
        framebuffer.getColorRenderbuffer();
      }).toThrowDeveloperError();

      expect(function () {
        framebuffer.getColorRenderbuffer(-1);
      }).toThrowDeveloperError();

      expect(function () {
        framebuffer.getColorRenderbuffer(
          ContextLimits.maximumColorAttachments + 1,
        );
      }).toThrowDeveloperError();
    });

    it("fails to destroy", function () {
      const f = new Framebuffer({
        colorTextures: [new Texture({ context, width: 1, height: 1 })],
      });
      f.destroy();

      expect(function () {
        f.destroy();
      }).toThrowDeveloperError();
    });

    it("throws when there are no attachments", function () {
      expect(function () {
        return new Framebuffer();
      }).toThrowDeveloperError();
    });
  },
  "WebGL",
);
