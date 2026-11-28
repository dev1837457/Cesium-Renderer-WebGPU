import {
  BoundingRectangle,
  Color,
  ComponentDatatype,
  IndexDatatype,
  PrimitiveType,
  WebGLConstants,
  WindingOrder,
} from "@cesium/core";
import {
  Buffer,
  BufferUsage,
  ClearCommand,
  ContextLimits,
  DrawCommand,
  Framebuffer,
  MultisampleFramebuffer,
  Renderbuffer,
  RenderbufferFormat,
  RenderState,
  ShaderProgram,
  Texture,
  VertexArray,
  BlendingState,
} from "../../index.js";
import { createWebGPUContext } from "../../../../Specs/createContext.js";
import {
  expectWebGPUPixels,
  readWebGPUPixels,
} from "../../../../Specs/webgpu.js";

describe(
  "Renderer/Draw",
  function () {
    let context;
    let sp;
    let va;

    const positionShader = `
      @vertex fn main(@location(0) position: vec4f) -> @builtin(position) vec4f {
        return position;
      }`;
    const whiteShader =
      "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }";

    beforeAll(async function () {
      context = await createWebGPUContext();
    });

    afterAll(function () {
      context?.destroyForSpecs();
    });

    afterEach(function () {
      sp = sp && sp.destroy();
      va = va && va.destroy();
    });

    it("draws a white point", async function () {
      sp = ShaderProgram.fromCache({
        context,
        vertexShaderSource: `
          @vertex fn main() -> @builtin(position) vec4f {
            return vec4f(0.0, 0.0, 0.0, 1.0);
          }`,
        fragmentShaderSource: whiteShader,
      });
      const command = new DrawCommand({
        primitiveType: PrimitiveType.POINTS,
        shaderProgram: sp,
        count: 1,
      });
      const pixels = await readWebGPUPixels(context, () =>
        command.execute(context),
      );
      expectWebGPUPixels(pixels, [255, 255, 255, 255]);
    });

    it("draws a white point with an index buffer", async function () {
      sp = ShaderProgram.fromCache({
        context,
        vertexShaderSource: `
          @vertex fn main(@location(0) position: vec4f) -> @builtin(position) vec4f {
            return position;
          }`,
        fragmentShaderSource:
          "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
      });
      const indexBuffer = Buffer.createIndexBuffer({
        context,
        typedArray: new Uint16Array([1, 0, 1]),
        indexDatatype: IndexDatatype.UNSIGNED_SHORT,
      });
      va = new VertexArray({
        context,
        attributes: [
          {
            index: 0,
            vertexBuffer: Buffer.createVertexBuffer({
              context,
              typedArray: new Float32Array([0, 0, 0.5, 1, 1.5, 1.5, 0.5, 1]),
            }),
            componentsPerAttribute: 4,
          },
        ],
        indexBuffer,
      });
      const command = new DrawCommand({
        primitiveType: PrimitiveType.POINTS,
        shaderProgram: sp,
        vertexArray: va,
        offset: 1,
        count: 1,
      });
      const pixels = await readWebGPUPixels(context, () => {
        ClearCommand.ALL.execute(context);
        command.execute(context);
      });
      expectWebGPUPixels(pixels, [255, 255, 255, 255]);
      const pickedIndices = new Uint16Array(2);
      await indexBuffer.getBufferData(pickedIndices, 2);
      expect(Array.from(pickedIndices)).toEqual([0, 1]);
    });

    it("draws an indexed triangle fan with an offset and count", async function () {
      sp = ShaderProgram.fromCache({
        context,
        vertexShaderSource: positionShader,
        fragmentShaderSource: whiteShader,
      });
      const indexBuffer = Buffer.createIndexBuffer({
        context,
        typedArray: new Uint16Array([0, 3, 0, 1, 2, 3]),
        indexDatatype: IndexDatatype.UNSIGNED_SHORT,
      });
      va = new VertexArray({
        context,
        attributes: [
          {
            index: 0,
            vertexBuffer: Buffer.createVertexBuffer({
              context,
              typedArray: new Float32Array([
                -0.8, -0.8, 0.5, 1.0, 0.8, -0.8, 0.5, 1.0, 0.8, 0.5, 0.5, 1.0,
                -0.8, 0.8, 0.5, 1.0,
              ]),
            }),
            componentsPerAttribute: 4,
          },
        ],
        indexBuffer,
      });
      const command = new DrawCommand({
        primitiveType: PrimitiveType.TRIANGLE_FAN,
        shaderProgram: sp,
        vertexArray: va,
        count: 4,
        offset: 2,
      });
      const pixels = await readWebGPUPixels(context, () => {
        ClearCommand.ALL.execute(context);
        command.execute(context);
      });
      expectWebGPUPixels(pixels, [255, 255, 255, 255]);
    });

    it("closes a line loop", async function () {
      sp = ShaderProgram.fromCache({
        context,
        vertexShaderSource: positionShader,
        fragmentShaderSource: whiteShader,
      });
      va = new VertexArray({
        context,
        attributes: [
          {
            index: 0,
            vertexBuffer: Buffer.createVertexBuffer({
              context,
              typedArray: new Float32Array([
                -1.0, -1.0, 0.5, 1.0, -1.0, 1.0, 0.5, 1.0, 1.0, 1.0, 0.5, 1.0,
              ]),
            }),
            componentsPerAttribute: 4,
          },
        ],
      });
      const command = new DrawCommand({
        primitiveType: PrimitiveType.LINE_STRIP,
        shaderProgram: sp,
        vertexArray: va,
      });
      async function sample() {
        return readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
          command.execute(context);
        });
      }
      expectWebGPUPixels(await sample(), [0, 0, 0, 255]);
      command.primitiveType = PrimitiveType.LINE_LOOP;
      expectWebGPUPixels(await sample(), [255, 255, 255, 255]);
    });

    it("draws a red point with two vertex buffers", async function () {
      const vs = `
        struct Vertex {
          @builtin(position) position: vec4f,
          @location(0) value: f32,
        }
        @vertex fn main(@location(0) position: vec4f, @location(1) intensity: f32) -> Vertex {
          return Vertex(position, intensity);
        }`;
      const fs = `
        @fragment fn main(@location(0) value: f32) -> @location(0) vec4f {
          return vec4f(value, 0.0, 0.0, 1.0);
        }`;
      sp = ShaderProgram.fromCache({
        context: context,
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
        attributeLocations: {
          position: 0,
          intensity: 1,
        },
      });

      va = new VertexArray({
        context: context,
        attributes: [
          {
            index: 0,
            vertexBuffer: Buffer.createVertexBuffer({
              context: context,
              typedArray: new Float32Array([0, 0, 0, 1]),
              usage: BufferUsage.STATIC_DRAW,
            }),
            componentsPerAttribute: 4,
          },
          {
            index: 1,
            vertexBuffer: Buffer.createVertexBuffer({
              context: context,
              typedArray: new Float32Array([1]),
              usage: BufferUsage.STATIC_DRAW,
            }),
            componentsPerAttribute: 1,
          },
        ],
      });

      expectWebGPUPixels(
        await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
        }),
        [0, 0, 0, 255],
      );

      const command = new DrawCommand({
        primitiveType: PrimitiveType.POINTS,
        shaderProgram: sp,
        vertexArray: va,
      });
      expectWebGPUPixels(
        await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
          command.execute(context);
        }),
        [255, 0, 0, 255],
      );
    });

    it("draws a red point with one interleaved vertex buffers", async function () {
      const vs = `
        struct Vertex {
          @builtin(position) position: vec4f,
          @location(0) value: f32,
        }
        @vertex fn main(@location(0) position: vec4f, @location(1) intensity: f32) -> Vertex {
          return Vertex(position, intensity);
        }`;
      const fs = `
        @fragment fn main(@location(0) value: f32) -> @location(0) vec4f {
          return vec4f(value, 0.0, 0.0, 1.0);
        }`;
      sp = ShaderProgram.fromCache({
        context: context,
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
        attributeLocations: {
          position: 0,
          intensity: 1,
        },
      });

      const stride = 5 * Float32Array.BYTES_PER_ELEMENT;
      const vertexBuffer = Buffer.createVertexBuffer({
        context: context,
        typedArray: new Float32Array([0, 0, 0, 1, 1]),
        usage: BufferUsage.STATIC_DRAW,
      });

      va = new VertexArray({
        context: context,
        attributes: [
          {
            index: 0,
            vertexBuffer: vertexBuffer,
            componentsPerAttribute: 4,
            offsetInBytes: 0,
            strideInBytes: stride,
          },
          {
            index: 1,
            vertexBuffer: vertexBuffer,
            componentsPerAttribute: 1,
            offsetInBytes: 4 * Float32Array.BYTES_PER_ELEMENT,
            strideInBytes: stride,
          },
        ],
      });

      expectWebGPUPixels(
        await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
        }),
        [0, 0, 0, 255],
      );

      const command = new DrawCommand({
        primitiveType: PrimitiveType.POINTS,
        shaderProgram: sp,
        vertexArray: va,
      });
      expectWebGPUPixels(
        await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
          command.execute(context);
        }),
        [255, 0, 0, 255],
      );
    });

    it("draws with scissor test", async function () {
      const vs = positionShader;
      const fs = whiteShader;
      sp = ShaderProgram.fromCache({
        context: context,
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
        attributeLocations: {
          position: 0,
        },
      });

      va = new VertexArray({
        context: context,
        attributes: [
          {
            index: 0,
            vertexBuffer: Buffer.createVertexBuffer({
              context: context,
              typedArray: new Float32Array([0, 0, 0, 1]),
              usage: BufferUsage.STATIC_DRAW,
            }),
            componentsPerAttribute: 4,
          },
        ],
      });

      // 1 of 3:  Clear to black
      expectWebGPUPixels(
        await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
        }),
        [0, 0, 0, 255],
      );

      // 2 of 3:  Render point - fails scissor test
      let command = new DrawCommand({
        primitiveType: PrimitiveType.POINTS,
        shaderProgram: sp,
        vertexArray: va,
        renderState: RenderState.fromCache({
          scissorTest: {
            enabled: true,
            rectangle: new BoundingRectangle(1, 1, 0, 0),
          },
        }),
      });
      expectWebGPUPixels(
        await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
          command.execute(context);
        }),
        [0, 0, 0, 255],
      );

      // 3 of 3:  Render point - passes scissor test
      command = new DrawCommand({
        primitiveType: PrimitiveType.POINTS,
        shaderProgram: sp,
        vertexArray: va,
        renderState: RenderState.fromCache({
          scissorTest: {
            enabled: true,
            rectangle: new BoundingRectangle(0, 0, 1, 1),
          },
        }),
      });
      expectWebGPUPixels(
        await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
          command.execute(context);
        }),
        [255, 255, 255, 255],
      );
    });

    it("draws with color mask", async function () {
      const vs = positionShader;
      const fs = whiteShader;
      sp = ShaderProgram.fromCache({
        context: context,
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
        attributeLocations: {
          position: 0,
        },
      });

      va = new VertexArray({
        context: context,
        attributes: [
          {
            index: 0,
            vertexBuffer: Buffer.createVertexBuffer({
              context: context,
              typedArray: new Float32Array([0, 0, 0, 1]),
              usage: BufferUsage.STATIC_DRAW,
            }),
            componentsPerAttribute: 4,
          },
        ],
      });

      const framebuffer = new Framebuffer({
        colorTextures: [new Texture({ context, width: 1, height: 1 })],
      });
      const clear = new ClearCommand({ framebuffer, color: Color.BLACK });
      const read = (encode) =>
        readWebGPUPixels(context, encode, { framebuffer });
      try {
        expectWebGPUPixels(
          await read(() => clear.execute(context)),
          [0, 0, 0, 255],
        );

        // 2 of 3:  Render point - blue color mask
        let command = new DrawCommand({
          framebuffer,
          primitiveType: PrimitiveType.POINTS,
          shaderProgram: sp,
          vertexArray: va,
          renderState: RenderState.fromCache({
            colorMask: {
              red: true,
              green: false,
              blue: false,
              alpha: false,
            },
          }),
        });
        expectWebGPUPixels(
          await read(() => command.execute(context)),
          [255, 0, 0, 255],
        );

        // 3 of 3:  Render point - red color mask (blue channel not touched)
        command = new DrawCommand({
          framebuffer,
          primitiveType: PrimitiveType.POINTS,
          shaderProgram: sp,
          vertexArray: va,
          renderState: RenderState.fromCache({
            colorMask: {
              red: false,
              green: false,
              blue: true,
              alpha: false,
            },
          }),
        });
        expectWebGPUPixels(
          await read(() => command.execute(context)),
          [255, 0, 255, 255],
        );
      } finally {
        framebuffer.destroy();
      }
    });

    async function rendersTwoBlendedDraws(
      color,
      blending,
      expectedSecond,
      epsilon,
    ) {
      const framebuffer = new Framebuffer({
        colorTextures: [new Texture({ context, width: 1, height: 1 })],
      });
      try {
        const command = context.createViewportQuadCommand(
          `@fragment fn main() -> @location(0) vec4f { return vec4f(${color}); }`,
          { framebuffer, renderState: RenderState.fromCache({ blending }) },
        );
        sp = command.shaderProgram;
        const clear = new ClearCommand({
          framebuffer,
          color: Color.TRANSPARENT,
        });
        const options = { framebuffer };
        const cleared = await readWebGPUPixels(
          context,
          () => clear.execute(context),
          options,
        );
        expectWebGPUPixels(cleared, [0, 0, 0, 0]);

        const first = await readWebGPUPixels(
          context,
          () => command.execute(context),
          options,
        );
        expectWebGPUPixels(first, [127, 127, 127, 127], 1);
        const second = await readWebGPUPixels(
          context,
          () => command.execute(context),
          options,
        );
        expectWebGPUPixels(second, expectedSecond, epsilon);
      } finally {
        framebuffer.destroy();
      }
    }

    it("draws with additive blending", async function () {
      await rendersTwoBlendedDraws(
        "0.5",
        {
          enabled: true,
          functionSourceRgb: WebGLConstants.ONE,
          functionSourceAlpha: WebGLConstants.ONE,
          functionDestinationRgb: WebGLConstants.ONE,
          functionDestinationAlpha: WebGLConstants.ONE,
        },
        [254, 254, 254, 254],
        1,
      );
    });

    it("draws with alpha blending", async function () {
      await rendersTwoBlendedDraws(
        "1.0, 1.0, 1.0, 0.5",
        {
          enabled: true,
          equationAlpha: WebGLConstants.FUNC_SUBTRACT,
          functionSourceRgb: WebGLConstants.SRC_ALPHA,
          functionSourceAlpha: WebGLConstants.ONE,
          functionDestinationRgb: WebGLConstants.ONE_MINUS_SRC_ALPHA,
          functionDestinationAlpha: WebGLConstants.ZERO,
        },
        [191, 191, 191, 127],
        2,
      );
    });

    async function drawWithBlendConstant(sourceRgb, expected) {
      const framebuffer = new Framebuffer({
        colorTextures: [new Texture({ context, width: 1, height: 1 })],
      });
      try {
        const command = context.createViewportQuadCommand(
          "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
          {
            framebuffer,
            renderState: RenderState.fromCache({
              blending: {
                enabled: true,
                color: new Color(0.25, 0.5, 0.75, 0.125),
                functionSourceRgb: sourceRgb,
                functionSourceAlpha: WebGLConstants.ONE_MINUS_CONSTANT_ALPHA,
                functionDestinationRgb: WebGLConstants.ZERO,
                functionDestinationAlpha: WebGLConstants.ZERO,
              },
            }),
          },
        );
        sp = command.shaderProgram;
        const pixels = await readWebGPUPixels(
          context,
          () => {
            new ClearCommand({ color: Color.TRANSPARENT, framebuffer }).execute(
              context,
            );
            command.execute(context);
          },
          { framebuffer },
        );
        expectWebGPUPixels(pixels, expected, 1);
      } finally {
        framebuffer.destroy();
      }
    }

    it("draws with blend color", async function () {
      await drawWithBlendConstant(
        WebGLConstants.CONSTANT_COLOR,
        [64, 128, 191, 223],
      );
    });

    it("uses the scalar blend alpha for each color channel", async function () {
      await drawWithBlendConstant(
        WebGLConstants.CONSTANT_ALPHA,
        [32, 32, 32, 223],
      );
    });

    it("draws with culling", async function () {
      const vs = positionShader;
      const fs = whiteShader;
      sp = ShaderProgram.fromCache({
        context: context,
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
        attributeLocations: {
          position: 0,
        },
      });

      va = new VertexArray({
        context: context,
        attributes: [
          {
            index: 0,
            vertexBuffer: Buffer.createVertexBuffer({
              context: context,
              typedArray: new Float32Array([
                -1000, -1000, 0, 1, 1000, -1000, 0, 1, -1000, 1000, 0, 1, 1000,
                1000, 0, 1,
              ]),
              usage: BufferUsage.STATIC_DRAW,
            }),
            componentsPerAttribute: 4,
          },
        ],
      });

      // 1 of 3:  Clear to black
      expectWebGPUPixels(
        await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
        }),
        [0, 0, 0, 255],
      );

      // 2 of 3:  Cull front faces - nothing is drawn
      let command = new DrawCommand({
        primitiveType: PrimitiveType.TRIANGLE_STRIP,
        shaderProgram: sp,
        vertexArray: va,
        renderState: RenderState.fromCache({
          cull: {
            enabled: true,
            face: WebGLConstants.FRONT,
          },
        }),
      });
      expectWebGPUPixels(
        await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
          command.execute(context);
        }),
        [0, 0, 0, 255],
      );

      // 3 of 3:  Cull back faces - nothing is culled
      command = new DrawCommand({
        primitiveType: PrimitiveType.TRIANGLE_STRIP,
        shaderProgram: sp,
        vertexArray: va,
        renderState: RenderState.fromCache({
          cull: {
            enabled: true,
            face: WebGLConstants.BACK,
          },
        }),
      });
      expectWebGPUPixels(
        await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
          command.execute(context);
        }),
        [255, 255, 255, 255],
      );
    });

    it("draws with front face winding order", async function () {
      const vs = positionShader;
      const fs = whiteShader;
      sp = ShaderProgram.fromCache({
        context: context,
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
        attributeLocations: {
          position: 0,
        },
      });

      va = new VertexArray({
        context: context,
        attributes: [
          {
            index: 0,
            vertexBuffer: Buffer.createVertexBuffer({
              context: context,
              typedArray: new Float32Array([
                -1000, -1000, 0, 1, 1000, -1000, 0, 1, -1000, 1000, 0, 1, 1000,
                1000, 0, 1,
              ]),
              usage: BufferUsage.STATIC_DRAW,
            }),
            componentsPerAttribute: 4,
          },
        ],
      });

      // 1 of 3:  Clear to black
      expectWebGPUPixels(
        await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
        }),
        [0, 0, 0, 255],
      );

      // 2 of 3:  Cull back faces with opposite winding order - nothing is drawn
      let command = new DrawCommand({
        primitiveType: PrimitiveType.TRIANGLE_STRIP,
        shaderProgram: sp,
        vertexArray: va,
        renderState: RenderState.fromCache({
          frontFace: WindingOrder.CLOCKWISE,
          cull: {
            enabled: true,
            face: WebGLConstants.BACK,
          },
        }),
      });
      expectWebGPUPixels(
        await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
          command.execute(context);
        }),
        [0, 0, 0, 255],
      );

      // 3 of 3:  Cull back faces with correct winding order - nothing is culled
      command = new DrawCommand({
        primitiveType: PrimitiveType.TRIANGLE_STRIP,
        shaderProgram: sp,
        vertexArray: va,
        renderState: RenderState.fromCache({
          frontFace: WindingOrder.COUNTER_CLOCKWISE,
          cull: {
            enabled: true,
            face: WebGLConstants.BACK,
          },
        }),
      });
      expectWebGPUPixels(
        await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
          command.execute(context);
        }),
        [255, 255, 255, 255],
      );
    });

    it("draws with the depth test", async function () {
      const framebuffer = new Framebuffer({
        colorTextures: [new Texture({ context, width: 1, height: 1 })],
        depthTexture: new Texture({
          context,
          width: 1,
          height: 1,
          format: "depth32float",
        }),
      });
      try {
        sp = ShaderProgram.fromCache({
          context,
          vertexShaderSource: `
            @vertex fn main(@location(0) position: vec4f) -> @builtin(position) vec4f {
              return position;
            }`,
          fragmentShaderSource:
            "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }",
        });
        va = new VertexArray({
          context,
          attributes: [
            {
              index: 0,
              vertexBuffer: Buffer.createVertexBuffer({
                context,
                typedArray: new Float32Array([
                  -1, -1, 0.5, 1, 1, -1, 0.5, 1, -1, 1, 0.5, 1, 1, 1, 0.5, 1,
                ]),
              }),
              componentsPerAttribute: 4,
            },
          ],
        });
        const command = new DrawCommand({
          framebuffer,
          primitiveType: PrimitiveType.TRIANGLE_STRIP,
          shaderProgram: sp,
          vertexArray: va,
          renderState: RenderState.fromCache({
            depthTest: { enabled: true, func: WebGLConstants.LEQUAL },
          }),
        });
        const clear = new ClearCommand({
          framebuffer,
          color: Color.BLACK,
          depth: 1,
        });
        const encode = () => {
          clear.execute(context);
          command.execute(context);
        };
        const visible = await readWebGPUPixels(context, encode, {
          framebuffer,
        });
        expectWebGPUPixels(visible, [255, 255, 255, 255]);

        clear.depth = 0;
        const hidden = await readWebGPUPixels(context, encode, { framebuffer });
        expectWebGPUPixels(hidden, [0, 0, 0, 255]);
      } finally {
        framebuffer.destroy();
      }
    });

    it("draws with depth range", async function () {
      const gpuContext = context;
      const range = RenderState.fromCache({
        depthRange: { near: 0.25, far: 0.75 },
      });
      const shader = `
        @fragment fn main(@builtin(position) position: vec4f) -> @location(0) vec4f {
          return vec4f(position.z, 0.0, 0.0, 1.0);
        }`;
      for (const [depth, expected] of [
        [0, 64],
        [1, 191],
      ]) {
        sp = ShaderProgram.fromCache({
          context: gpuContext,
          vertexShaderSource: `
            @vertex fn main(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
              let corners = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
              return vec4f(corners[index], ${depth}.0, 1.0);
            }`,
          fragmentShaderSource: shader,
        });
        const command = new DrawCommand({
          count: 3,
          renderState: range,
          shaderProgram: sp,
        });
        expectWebGPUPixels(
          await readWebGPUPixels(gpuContext, () => {
            ClearCommand.ALL.execute(gpuContext);
            command.execute(gpuContext);
          }),
          [expected, 0, 0, 255],
          1,
        );
        sp = sp.destroy();
      }
    });

    it("draws with line width", async function () {
      const vs = positionShader;
      const fs = whiteShader;
      sp = ShaderProgram.fromCache({
        context: context,
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
        attributeLocations: {
          position: 0,
        },
      });

      va = new VertexArray({
        context: context,
        attributes: [
          {
            index: 0,
            vertexBuffer: Buffer.createVertexBuffer({
              context: context,
              typedArray: new Float32Array([
                -1000, -1000, 0, 1, 1000, 1000, 0, 1,
              ]),
              usage: BufferUsage.STATIC_DRAW,
            }),
            componentsPerAttribute: 4,
          },
        ],
      });

      expectWebGPUPixels(
        await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
        }),
        [0, 0, 0, 255],
      );

      const command = new DrawCommand({
        primitiveType: PrimitiveType.LINES,
        shaderProgram: sp,
        vertexArray: va,
        renderState: RenderState.fromCache({
          lineWidth: ContextLimits.maximumAliasedLineWidth,
          // May only be 1.
        }),
      });
      const pixel = await readWebGPUPixels(context, () =>
        command.execute(context),
      );
      expect(pixel[0]).toBeGreaterThan(0);
    });

    it("draws with polygon offset", async function () {
      const vs = positionShader;
      const fs = whiteShader;
      sp = ShaderProgram.fromCache({
        context: context,
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
        attributeLocations: {
          position: 0,
        },
      });

      va = new VertexArray({
        context: context,
        attributes: [
          {
            index: 0,
            vertexBuffer: Buffer.createVertexBuffer({
              context: context,
              typedArray: new Float32Array([0, 0, 0, 1]),
              usage: BufferUsage.STATIC_DRAW,
            }),
            componentsPerAttribute: 4,
          },
        ],
      });

      expectWebGPUPixels(
        await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
        }),
        [0, 0, 0, 255],
      );

      const command = new DrawCommand({
        primitiveType: PrimitiveType.POINTS,
        shaderProgram: sp,
        vertexArray: va,
        renderState: RenderState.fromCache({
          polygonOffset: {
            enabled: true,
            factor: 1,
            units: 1,
          },
        }),
      });
      expectWebGPUPixels(
        await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
          command.execute(context);
        }),
        [255, 255, 255, 255],
      );
    });

    it("draws with sample coverage", async function () {
      const framebuffer = new MultisampleFramebuffer({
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
      });
      const target = framebuffer.getRenderFramebuffer();
      const draw = context.createViewportQuadCommand(whiteShader, {
        framebuffer: target,
      });
      sp = draw.shaderProgram;
      const clear = new ClearCommand({
        framebuffer: target,
        color: Color.BLACK,
      });
      try {
        async function drawWithCoverage(sampleCoverage) {
          draw.renderState = RenderState.fromCache({ sampleCoverage });
          return readWebGPUPixels(
            context,
            () => {
              clear.execute(context);
              draw.execute(context);
              framebuffer.blitFramebuffers(context);
            },
            { framebuffer: framebuffer.getColorFramebuffer() },
          );
        }

        expectWebGPUPixels(
          await drawWithCoverage({ enabled: true, value: 0 }),
          [0, 0, 0, 255],
        );
        expectWebGPUPixels(
          await drawWithCoverage({ enabled: true, value: 0.5 }),
          [128, 128, 128, 255],
          1,
        );
        expectWebGPUPixels(
          await drawWithCoverage({ enabled: true, value: 0.5, invert: true }),
          [128, 128, 128, 255],
          1,
        );
        expectWebGPUPixels(
          await drawWithCoverage({ enabled: false }),
          [255, 255, 255, 255],
        );
      } finally {
        framebuffer.destroy();
      }
    });

    it("draws with stencil test (front)", async function () {
      if (context.stencilBits === 0) {
        return;
      }

      const vs = `
        @vertex fn main(@location(0) position: vec4f) -> @builtin(position) vec4f {
          return position;
        }`;
      const fs =
        "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }";
      sp = ShaderProgram.fromCache({
        context: context,
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
        attributeLocations: {
          position: 0,
        },
      });

      va = new VertexArray({
        context: context,
        attributes: [
          {
            index: 0,
            vertexBuffer: Buffer.createVertexBuffer({
              context: context,
              typedArray: new Float32Array([
                -1000, -1000, 0, 1, 1000, -1000, 0, 1, -1000, 1000, 0, 1, 1000,
                1000, 0, 1,
              ]),
              usage: BufferUsage.STATIC_DRAW,
            }),
            componentsPerAttribute: 4,
          },
        ],
      });

      const rs = RenderState.fromCache({
        stencilTest: {
          enabled: true,
          frontFunction: WebGLConstants.EQUAL,
          reference: 1,
          mask: 1,
        },
      });

      // 1 of 4.  Clear, including stencil
      expectWebGPUPixels(
        await readWebGPUPixels(context, () =>
          ClearCommand.ALL.execute(context),
        ),
        [0, 0, 0, 255],
      );

      // 2 of 4.  Render where stencil is set - nothing is drawn
      let command = new DrawCommand({
        primitiveType: PrimitiveType.TRIANGLE_STRIP,
        shaderProgram: sp,
        vertexArray: va,
        renderState: rs,
      });
      expectWebGPUPixels(
        await readWebGPUPixels(context, () => command.execute(context)),
        [0, 0, 0, 255],
      );

      // 3 of 4.  Render to stencil only, increment
      command = new DrawCommand({
        primitiveType: PrimitiveType.TRIANGLE_STRIP,
        shaderProgram: sp,
        vertexArray: va,
        renderState: RenderState.fromCache({
          colorMask: {
            red: false,
            green: false,
            blue: false,
            alpha: false,
          },
          stencilTest: {
            enabled: true,
            frontOperation: {
              zPass: WebGLConstants.INCR,
            },
          },
        }),
      });
      expectWebGPUPixels(
        await readWebGPUPixels(context, () => command.execute(context)),
        [0, 0, 0, 255],
      );

      // 4 of 4.  Render where stencil is set
      command = new DrawCommand({
        primitiveType: PrimitiveType.TRIANGLE_STRIP,
        shaderProgram: sp,
        vertexArray: va,
        renderState: rs,
      });
      expectWebGPUPixels(
        await readWebGPUPixels(context, () => command.execute(context)),
        [255, 255, 255, 255],
      );
    });

    it("draws with stencil test (back)", async function () {
      if (context.stencilBits === 0) {
        return;
      }

      const vs = `
        @vertex fn main(@location(0) position: vec4f) -> @builtin(position) vec4f {
          return position;
        }`;
      const fs =
        "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }";
      sp = ShaderProgram.fromCache({
        context: context,
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
        attributeLocations: {
          position: 0,
        },
      });

      va = new VertexArray({
        context: context,
        attributes: [
          {
            index: 0,
            vertexBuffer: Buffer.createVertexBuffer({
              context: context,
              typedArray: new Float32Array([
                -1000, -1000, 0, 1, 1000, -1000, 0, 1, -1000, 1000, 0, 1, 1000,
                1000, 0, 1,
              ]),
              usage: BufferUsage.STATIC_DRAW,
            }),
            componentsPerAttribute: 4,
          },
        ],
      });

      const rs = RenderState.fromCache({
        frontFace: WindingOrder.CLOCKWISE,
        stencilTest: {
          enabled: true,
          backFunction: WebGLConstants.NOTEQUAL,
          reference: 0,
        },
      });

      // 1 of 4.  Clear, including stencil
      expectWebGPUPixels(
        await readWebGPUPixels(context, () =>
          ClearCommand.ALL.execute(context),
        ),
        [0, 0, 0, 255],
      );

      // 2 of 4.  Render where stencil is set - nothing is drawn
      let command = new DrawCommand({
        primitiveType: PrimitiveType.TRIANGLE_STRIP,
        shaderProgram: sp,
        vertexArray: va,
        renderState: rs,
      });
      expectWebGPUPixels(
        await readWebGPUPixels(context, () => command.execute(context)),
        [0, 0, 0, 255],
      );

      // 3 of 4.  Render to stencil only, increment
      command = new DrawCommand({
        primitiveType: PrimitiveType.TRIANGLE_STRIP,
        shaderProgram: sp,
        vertexArray: va,
        renderState: RenderState.fromCache({
          frontFace: WindingOrder.CLOCKWISE,
          colorMask: {
            red: false,
            green: false,
            blue: false,
            alpha: false,
          },
          stencilTest: {
            enabled: true,
            backOperation: {
              zPass: WebGLConstants.INVERT,
            },
          },
        }),
      });
      expectWebGPUPixels(
        await readWebGPUPixels(context, () => command.execute(context)),
        [0, 0, 0, 255],
      );

      // 4 of 4.  Render where stencil is set
      command = new DrawCommand({
        primitiveType: PrimitiveType.TRIANGLE_STRIP,
        shaderProgram: sp,
        vertexArray: va,
        renderState: rs,
      });
      expectWebGPUPixels(
        await readWebGPUPixels(context, () => command.execute(context)),
        [255, 255, 255, 255],
      );
    });

    it("draws with an offset and count", async function () {
      const vs = positionShader;
      const fs = whiteShader;
      sp = ShaderProgram.fromCache({
        context: context,
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
        attributeLocations: {
          position: 0,
        },
      });

      va = new VertexArray({
        context: context,
        attributes: [
          {
            index: 0,
            vertexBuffer: Buffer.createVertexBuffer({
              context: context,
              typedArray: new Float32Array([0, 0, 0, -1, 0, 0, 0, 1]),
              usage: BufferUsage.STATIC_DRAW,
            }),
            componentsPerAttribute: 4,
          },
        ],
      });

      expectWebGPUPixels(
        await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
        }),
        [0, 0, 0, 255],
      );

      // The first point in the vertex buffer does not generate any pixels
      let command = new DrawCommand({
        primitiveType: PrimitiveType.POINTS,
        offset: 0,
        count: 1,
        shaderProgram: sp,
        vertexArray: va,
      });
      expectWebGPUPixels(
        await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
          command.execute(context);
        }),
        [0, 0, 0, 255],
      );

      command = new DrawCommand({
        primitiveType: PrimitiveType.POINTS,
        offset: 1,
        count: 1,
        shaderProgram: sp,
        vertexArray: va,
      });
      expectWebGPUPixels(
        await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
          command.execute(context);
        }),
        [255, 255, 255, 255],
      );
    });

    it("draws two instances of a point with different per-instance colors", async function () {
      const vs = `
        struct Vertex {
          @builtin(position) position: vec4f,
          @location(0) value: vec4f,
        }
        @vertex fn main(@location(0) position: vec4f, @location(1) color: vec4f) -> Vertex {
          return Vertex(position, color);
        }`;
      const fs = `
        @fragment fn main(@location(0) value: vec4f) -> @location(0) vec4f {
          return value;
        }`;
      sp = ShaderProgram.fromCache({
        context: context,
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
        attributeLocations: {
          position: 0,
          color: 1,
        },
      });

      va = new VertexArray({
        context: context,
        attributes: [
          {
            index: 0,
            vertexBuffer: Buffer.createVertexBuffer({
              context: context,
              typedArray: new Float32Array([0, 0, 0, 1]),
              usage: BufferUsage.STATIC_DRAW,
            }),
            componentsPerAttribute: 4,
          },
          {
            index: 1,
            vertexBuffer: Buffer.createVertexBuffer({
              context: context,
              typedArray: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255]),
              usage: BufferUsage.STATIC_DRAW,
            }),
            componentDatatype: ComponentDatatype.UNSIGNED_BYTE,
            componentsPerAttribute: 4,
            normalize: true,
            instanceDivisor: 1,
          },
        ],
      });

      expectWebGPUPixels(
        await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
        }),
        [0, 0, 0, 255],
      );

      const command = new DrawCommand({
        primitiveType: PrimitiveType.POINTS,
        shaderProgram: sp,
        vertexArray: va,
        instanceCount: 2,
        renderState: RenderState.fromCache({
          blending: BlendingState.ADDITIVE_BLEND,
        }),
      });
      expectWebGPUPixels(
        await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
          command.execute(context);
        }),
        [255, 255, 0, 255],
      );
    });

    it("fails to draw (missing command)", function () {
      expect(function () {
        context.draw();
      }).toThrowDeveloperError();
    });

    it("fails to draw (missing shaderProgram)", function () {
      expect(function () {
        context.draw({
          primitiveType: PrimitiveType.POINTS,
        });
      }).toThrowDeveloperError();
    });

    it("fails to draw (missing primitiveType)", function () {
      const vs = positionShader;
      const fs = whiteShader;
      sp = ShaderProgram.fromCache({
        context: context,
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
      });

      expect(function () {
        context.draw({
          shaderProgram: sp,
        });
      }).toThrowDeveloperError();
    });

    it("fails to draw (primitiveType)", function () {
      const vs = positionShader;
      const fs = whiteShader;
      sp = ShaderProgram.fromCache({
        context: context,
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
      });

      expect(function () {
        context.draw({
          primitiveType: "invalid value",
          shaderProgram: sp,
        });
      }).toThrowDeveloperError();
    });

    it("fails to draw (missing vertexArray)", function () {
      const vs = positionShader;
      const fs = whiteShader;
      sp = ShaderProgram.fromCache({
        context: context,
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
      });

      expect(function () {
        context.draw({
          primitiveType: PrimitiveType.POINTS,
          shaderProgram: sp,
        });
      }).toThrowDeveloperError();
    });

    it("fails to draw (negative offset)", function () {
      const vs = positionShader;
      const fs = whiteShader;
      sp = ShaderProgram.fromCache({
        context: context,
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
      });

      expect(function () {
        context.draw({
          primitiveType: PrimitiveType.POINTS,
          shaderProgram: sp,
          vertexArray: new VertexArray({
            context: context,
          }),
          offset: -1,
          count: 1,
        });
      }).toThrowDeveloperError();
    });

    it("throws if instanceCount is less than one", function () {
      const vs = positionShader;
      const fs = whiteShader;
      sp = ShaderProgram.fromCache({
        context: context,
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
        attributeLocations: {
          position: 0,
        },
      });

      va = new VertexArray({
        context: context,
        attributes: [
          {
            index: 0,
            vertexBuffer: Buffer.createVertexBuffer({
              context: context,
              typedArray: new Float32Array([0, 0, 0, 1]),
              usage: BufferUsage.STATIC_DRAW,
            }),
            componentsPerAttribute: 4,
          },
        ],
      });

      const command = new DrawCommand({
        primitiveType: PrimitiveType.POINTS,
        shaderProgram: sp,
        vertexArray: va,
        instanceCount: -1,
      });

      expect(function () {
        command.execute(context);
      }).toThrowDeveloperError();
    });
  },
  "WebGL",
);
