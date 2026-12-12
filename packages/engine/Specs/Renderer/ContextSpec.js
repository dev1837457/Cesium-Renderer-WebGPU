import { Color, IndexDatatype } from "@cesium/core";
import {
  Buffer,
  BufferUsage,
  Context,
  ContextLimits,
  ClearCommand,
  RenderState,
} from "../../index.js";
import { createWebGPUContext } from "../../../../Specs/createContext.js";
import {
  expectWebGPUPixels,
  readWebGPUPixels,
} from "../../../../Specs/webgpu.js";

describe(
  "Renderer/Context",
  function () {
    let context;

    beforeAll(async function () {
      context = await createWebGPUContext();
    });

    afterAll(function () {
      context?.destroyForSpecs();
    });

    it("has a unique ID", async function () {
      const c = await createWebGPUContext();
      expect(c.id).toBeDefined();
      expect(c.id).not.toEqual(context.id);
      c.destroyForSpecs();
    });

    it("get canvas", function () {
      expect(context.canvas).not.toBeNull();
    });

    it("get stencilBits", function () {
      expect(context.stencilBits).toBeGreaterThanOrEqual(0);
    });

    it("get maximumCombinedTextureImageUnits", function () {
      expect(
        ContextLimits.maximumCombinedTextureImageUnits,
      ).toBeGreaterThanOrEqual(32);
    });

    it("get maximumCubeMapSize", function () {
      expect(ContextLimits.maximumCubeMapSize).toBeGreaterThanOrEqual(2048);
    });

    it("get maximumFragmentUniformVectors", function () {
      expect(
        ContextLimits.maximumFragmentUniformVectors,
      ).toBeGreaterThanOrEqual(224);
    });

    it("get maximumTextureImageUnits", function () {
      expect(ContextLimits.maximumTextureImageUnits).toBeGreaterThanOrEqual(16);
    });

    it("get maximumRenderbufferSize", function () {
      expect(ContextLimits.maximumRenderbufferSize).toBeGreaterThanOrEqual(
        2048,
      );
    });

    it("get maximumTextureSize", function () {
      expect(ContextLimits.maximumTextureSize).toBeGreaterThanOrEqual(2048);
    });

    it("get maximum3DTextureSize", function () {
      expect(ContextLimits.maximum3DTextureSize).toBeGreaterThanOrEqual(256);
    });

    it("get maximumVaryingVectors", function () {
      expect(ContextLimits.maximumVaryingVectors).toBeGreaterThanOrEqual(15);
    });

    it("get maximumVertexAttributes", function () {
      expect(ContextLimits.maximumVertexAttributes).toBeGreaterThanOrEqual(16);
    });

    it("get maximumVertexTextureImageUnits", function () {
      expect(
        ContextLimits.maximumVertexTextureImageUnits,
      ).toBeGreaterThanOrEqual(16);
    });

    it("get maximumVertexUniformVectors", function () {
      expect(ContextLimits.maximumVertexUniformVectors).toBeGreaterThanOrEqual(
        256,
      );
    });

    it("get minimumAliasedLineWidth", function () {
      expect(ContextLimits.minimumAliasedLineWidth).toBeLessThanOrEqual(1);
    });

    it("get maximumAliasedLineWidth", function () {
      expect(ContextLimits.maximumAliasedLineWidth).toBeGreaterThanOrEqual(1);
    });

    it("get minimumAliasedPointSize", function () {
      expect(ContextLimits.minimumAliasedPointSize).toBeLessThanOrEqual(1);
    });

    it("get maximumAliasedPointSize", function () {
      expect(ContextLimits.maximumAliasedPointSize).toBeGreaterThanOrEqual(1);
    });

    it("get maximumViewportWidth", function () {
      expect(ContextLimits.maximumViewportWidth).toBeGreaterThan(0);
    });

    it("get maximumViewportHeight", function () {
      expect(ContextLimits.maximumViewportHeight).toBeGreaterThan(0);
    });

    it("evaluates fragment derivatives", async function () {
      const command = context.createViewportQuadCommand(`
        @fragment fn main(@builtin(position) position: vec4f) -> @location(0) vec4f {
          return vec4f(dpdx(position.x) - 1.0, dpdy(position.y) - 1.0, 1.0, 1.0);
        }`);
      try {
        const pixels = await readWebGPUPixels(context, () =>
          command.execute(context),
        );
        expectWebGPUPixels(pixels, [0, 0, 255, 255]);
      } finally {
        command.shaderProgram.destroy();
      }
    });

    it("isolates mutable uniforms and scissor state between draws", async function () {
      const target = await createWebGPUContext(undefined, 3, 1);
      const color = new Float32Array([1, 0, 0, 1]);
      const command = target.createViewportQuadCommand(
        `
        @group(0) @binding(0) var<uniform> color: vec4f;
        @fragment fn main() -> @location(0) vec4f { return color; }
        `,
        {
          uniformBinding: () => color,
          bindingKey: "scissored-uniform-draw",
          renderState: RenderState.fromCache({
            scissorTest: {
              enabled: true,
              rectangle: { x: 0, y: 0, width: 1, height: 1 },
            },
          }),
        },
      );
      try {
        const pixels = await readWebGPUPixels(target, () => {
          ClearCommand.ALL.execute(target);
          command.execute(target);
          color.set([0, 1, 0, 1]);
          command.renderState = RenderState.fromCache({
            viewport: { x: 1, y: 0, width: 2, height: 1 },
          });
          command.execute(target);
        });
        expectWebGPUPixels(
          pixels,
          [255, 0, 0, 255, 0, 255, 0, 255, 0, 255, 0, 255],
        );
      } finally {
        command.shaderProgram.destroy();
        target.destroyForSpecs();
      }
    });

    it("reuses draw-state uniform bindings with new data across frames", async function () {
      const color = new Float32Array([1, 0, 0, 1]);
      const pack = () => color;
      const bindings = [];
      const command = context.createViewportQuadCommand(
        `
        @group(0) @binding(0) var<uniform> color: vec4f;
        @fragment fn main() -> @location(0) vec4f { return color; }
        `,
        {
          bindingKey: "draw-state-uniform-reuse",
          getBindGroups(pipeline, command, context) {
            const group = context.getDrawStateUniformBindGroup(pipeline, pack);
            bindings.push(group);
            return [group];
          },
        },
      );
      try {
        const draw = () => command.execute(context);
        expectWebGPUPixels(
          await readWebGPUPixels(context, draw),
          [255, 0, 0, 255],
        );
        color.set([0, 1, 0, 1]);
        expectWebGPUPixels(
          await readWebGPUPixels(context, draw),
          [0, 255, 0, 255],
        );
        expect(bindings.length).toBe(2);
        expect(bindings[0]).toBe(bindings[1]);
      } finally {
        command.shaderProgram.destroy();
      }
    });

    it("reuses alternating texture bindings without sampling a stale view", async function () {
      let texture = context.defaultTexture;
      const command = context.createViewportQuadCommand(
        `
        @group(0) @binding(0) var image: texture_2d<f32>;
        @fragment fn main() -> @location(0) vec4f {
          return textureLoad(image, vec2i(0), 0);
        }
        `,
        {
          textureBindings: ["image"],
          uniformMap: { image: () => texture },
        },
      );
      const create = spyOn(context.device, "createBindGroup").and.callThrough();
      try {
        const draw = () => command.execute(context);
        expectWebGPUPixels(
          await readWebGPUPixels(context, draw),
          [255, 255, 255, 255],
        );
        texture = context.defaultEmissiveTexture;
        expectWebGPUPixels(
          await readWebGPUPixels(context, draw),
          [0, 0, 0, 255],
        );
        texture = context.defaultTexture;
        expectWebGPUPixels(
          await readWebGPUPixels(context, draw),
          [255, 255, 255, 255],
        );
        expect(create).toHaveBeenCalledTimes(2);
      } finally {
        command.shaderProgram.destroy();
      }
    });

    it("releases temporary resources and resets uploads after a failed queue write", function () {
      const failure = new Error("test upload failure");
      const write = spyOn(context.device.queue, "writeBuffer").and.throwError(
        failure,
      );
      const temporary = jasmine.createSpyObj("temporary", ["destroy"]);
      context.beginFrame();
      context.destroyAfterFrame(temporary);
      const data = new Float32Array([1, 2, 3, 4]);
      context.allocateUniformBuffer(data);
      context.allocateStorageBuffer(data);
      context.allocateVertexBuffer(data);
      expect(() => context.endFrame()).toThrow(failure);
      expect(temporary.destroy).toHaveBeenCalledTimes(1);
      write.and.callThrough();
      context.beginFrame();
      try {
        expect(context.allocateUniformBuffer(data).offset).toBe(0);
        expect(context.allocateStorageBuffer(data).offset).toBe(0);
        expect(context.allocateVertexBuffer(data).offset).toBe(0);
      } finally {
        context.abortFrame();
      }
      expect(temporary.destroy).toHaveBeenCalledTimes(1);
    });

    it("invalidates uniform reuse when the same pipeline switches packing functions", function () {
      const pipeline = { getBindGroupLayout: () => ({}) };
      const packRed = () => new Float32Array([1, 0, 0, 1]);
      const packGreen = () => new Float32Array([0, 1, 0, 1]);
      spyOn(context.device, "createBindGroup").and.callFake(() => ({}));
      context.beginFrame();
      try {
        const red = context.getDrawStateUniformBindGroup(pipeline, packRed);
        expect(context.getDrawStateUniformBindGroup(pipeline, packRed)).toBe(
          red,
        );
        const green = context.getDrawStateUniformBindGroup(pipeline, packGreen);
        expect(green).not.toBe(red);
        const shared = context.getSharedUniformBindGroup(pipeline, packGreen());
        expect(context.getSharedUniformBindGroup(pipeline, packGreen())).toBe(
          shared,
        );
        expect(
          context.getDrawStateUniformBindGroup(pipeline, packRed),
        ).not.toBe(shared);
      } finally {
        context.abortFrame();
      }
    });

    it("reuses the scissored clear pipeline across frames", async function () {
      const target = await createWebGPUContext(
        { alphaMode: "premultiplied" },
        2,
        1,
      );
      const createPipeline = spyOn(
        target.device,
        "createRenderPipeline",
      ).and.callThrough();
      const renderState = RenderState.fromCache({
        scissorTest: {
          enabled: true,
          rectangle: { x: 0, y: 0, width: 1, height: 1 },
        },
      });
      const clear = new ClearCommand({ color: Color.RED, renderState });
      const draw = () => {
        ClearCommand.ALL.execute(target);
        clear.execute(target);
      };

      try {
        expectWebGPUPixels(
          await readWebGPUPixels(target, draw),
          [255, 0, 0, 255, 0, 0, 0, 0],
        );
        clear.color = Color.BLUE;
        expectWebGPUPixels(
          await readWebGPUPixels(target, draw),
          [0, 0, 255, 255, 0, 0, 0, 0],
        );
        expect(createPipeline).toHaveBeenCalledTimes(1);
      } finally {
        target.destroyForSpecs();
      }
    });

    it("creates a buffer with 32-bit indices", function () {
      const buffer = Buffer.createIndexBuffer({
        context,
        typedArray: new Uint32Array([0, 1, 65536]),
        usage: BufferUsage.STREAM_DRAW,
        indexDatatype: IndexDatatype.UNSIGNED_INT,
      });
      expect(buffer.indexFormat).toBe("uint32");
      expect(buffer.numberOfIndices).toBe(3);
      buffer.destroy();
    });

    it("gets the depth texture extension", function () {
      expect(context.depthTexture).toBeDefined();
    });

    it("gets maximum texture filter anisotropy", function () {
      expect(ContextLimits.maximumTextureFilterAnisotropy).toBe(16);
    });

    it("writes fragment depth for depth testing", async function () {
      const renderState = RenderState.fromCache({
        depthTest: { enabled: true },
      });
      const shader = (color, depth) => `
        struct Output {
          @location(0) color: vec4f,
          @builtin(frag_depth) depth: f32,
        }
        @fragment fn main() -> Output { return Output(vec4f(${color}), ${depth}); }`;
      const red = context.createViewportQuadCommand(
        shader("1.0, 0.0, 0.0, 1.0", "0.5"),
        { renderState },
      );
      const green = context.createViewportQuadCommand(
        shader("0.0, 1.0, 0.0, 1.0", "0.0"),
        { renderState },
      );
      try {
        const redPixels = await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
          red.execute(context);
        });
        expectWebGPUPixels(redPixels, [255, 0, 0, 255]);
        const greenPixels = await readWebGPUPixels(context, () => {
          ClearCommand.ALL.execute(context);
          red.execute(context);
          green.execute(context);
        });
        expectWebGPUPixels(greenPixels, [0, 255, 0, 255]);
      } finally {
        green.shaderProgram.destroy();
        red.shaderProgram.destroy();
      }
    });

    it("gets the maximum number of draw buffers", function () {
      expect(ContextLimits.maximumDrawBuffers).toEqual(
        context.device.limits.maxColorAttachments,
      );
    });

    it("gets the maximum number of color attachments", function () {
      expect(ContextLimits.maximumColorAttachments).toBeGreaterThanOrEqual(4);
    });

    it("can create a pick ID and retrieve an object by pick color", function () {
      const o = {};
      const pickId = context.createPickId(o);

      expect(pickId).toBeDefined();
      expect(context.getObjectByPickColor(pickId.color.toRgba())).toBe(o);
    });

    it("throws when creating a pick ID without an object", function () {
      expect(function () {
        context.createPickId(undefined);
      }).toThrowDeveloperError();
    });

    it("returns undefined when retrieving an object by unknown pick color", function () {
      expect(
        context.getObjectByPickColor(Color.WHITE.toRgba()),
      ).toBeUndefined();
    });

    it("throws when getObjectByPickColor is called without a color", function () {
      expect(function () {
        context.getObjectByPickColor(undefined);
      }).toThrowDeveloperError();
    });

    it("fails to construct (null canvas)", function () {
      expect(function () {
        return new Context();
      }).toThrowDeveloperError();
    });

    it("isDestroyed", async function () {
      const c = await createWebGPUContext();
      expect(c.isDestroyed()).toEqual(false);
      c.destroyForSpecs();
      expect(c.isDestroyed()).toEqual(true);
    });

    it("destroying Context destroys a device it acquired", async function () {
      const ownedContext = await createWebGPUContext();
      const lost = ownedContext.device.lost;
      ownedContext.destroyForSpecs();
      expect((await lost).reason).toBe("destroyed");
    });

    it("uses a supplied device for multiple contexts", async function () {
      const shared = await createWebGPUContext({ device: context.device });
      expect(shared.device).toBe(context.device);
      shared.destroyForSpecs();
      const white = new ClearCommand({ color: Color.WHITE });
      const pixels = await readWebGPUPixels(context, () =>
        white.execute(context),
      );
      expectWebGPUPixels(pixels, [255, 255, 255, 255]);
    });

    it("destroying Context destroys objects in cache", async function () {
      const c = await createWebGPUContext();
      const destroyableObject = jasmine.createSpyObj("destroyableObject", [
        "destroy",
      ]);
      c.cache.foo = destroyableObject;
      c.destroyForSpecs();
      expect(destroyableObject.destroy).toHaveBeenCalled();
    });

    it("non-destroyable objects are allowed in the cache", async function () {
      const c = await createWebGPUContext();
      const nonDestroyableObject = {};
      c.cache.foo = nonDestroyableObject;
      c.destroyForSpecs();
    });

    it("returns the underlying drawingBufferWidth", async function () {
      const c = await createWebGPUContext(undefined, 1024, 768);
      expect(c.drawingBufferWidth).toBe(1024);
      c.destroyForSpecs();
    });

    it("returns the underlying drawingBufferHeight", async function () {
      const c = await createWebGPUContext(undefined, 1024, 768);
      expect(c.drawingBufferHeight).toBe(768);
      c.destroyForSpecs();
    });

    it("keeps a queued color clear when a later command clears depth", async function () {
      const color = Color.clone(Color.BLUE);
      const clearColor = new ClearCommand({ color });
      const clearDepth = new ClearCommand({ depth: 1.0 });
      const pixels = await readWebGPUPixels(context, () => {
        clearColor.execute(context);
        Color.clone(Color.RED, color);
        clearDepth.execute(context);
      });
      expectWebGPUPixels(pixels, [0, 0, 255, 255]);
    });

    it("readPixels", async function () {
      const command = new ClearCommand({ color: Color.WHITE });
      const pixels = await readWebGPUPixels(context, () =>
        command.execute(context),
      );
      expectWebGPUPixels(pixels, [255, 255, 255, 255]);
    });
  },
  "WebGL",
);
