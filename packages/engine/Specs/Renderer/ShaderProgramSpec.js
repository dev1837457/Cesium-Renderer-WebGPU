import { PrimitiveType } from "@cesium/core";
import {
  Buffer,
  DrawCommand,
  ShaderProgram,
  VertexArray,
} from "../../index.js";
import { createWebGPUContext } from "../../../../Specs/createContext.js";
import {
  expectWebGPUPixels,
  readWebGPUPixels,
} from "../../../../Specs/webgpu.js";

describe(
  "Renderer/ShaderProgram",
  function () {
    const vertex = `
      @vertex fn main() -> @builtin(position) vec4f {
        return vec4f(0.0, 0.0, 0.5, 1.0);
      }`;
    const fragment = `
      @fragment fn main() -> @location(0) vec4f {
        return vec4f(1.0);
      }`;
    const functions = `
      fn first(color: vec4f) -> vec4f { return color; }
      fn second(color: vec4f) -> vec4f { return first(color); }
      fn third(color: vec4f) -> vec4f { return second(color); }
      fn addAlpha(color: vec4f) -> vec4f {
        return vec4f(color.rgb, min(1.0, color.a + 0.25));
      }
      fn left(color: vec4f) -> vec4f { return addAlpha(color); }
      fn right(color: vec4f) -> vec4f { return addAlpha(color); }
      fn combined(color: vec4f) -> vec4f {
        return third(left(right(color))) + vec4f(0.25, 0.25, 0.0, 0.0);
      }
      // A reference to a missingFunction() in a comment is ignored.
      fn withComment(color: vec4f) -> vec4f { return first(color); }`;
    const white = [255, 255, 255, 255];
    let context;
    let program;
    let vertexArray;

    beforeAll(async function () {
      context = await createWebGPUContext({ alphaMode: "premultiplied" });
    });

    afterEach(function () {
      program = program?.destroy();
      vertexArray = vertexArray?.destroy();
    });

    afterAll(function () {
      context?.destroyForSpecs();
    });

    function createProgram(vertexShaderSource, fragmentShaderSource) {
      program = ShaderProgram.fromCache({
        context,
        vertexShaderSource,
        fragmentShaderSource,
      });
    }

    function render() {
      const command = new DrawCommand({
        primitiveType: PrimitiveType.POINTS,
        shaderProgram: program,
        vertexArray,
        count: 1,
      });
      return readWebGPUPixels(context, () => command.execute(context));
    }

    it("has vertex and fragment shader source", async function () {
      createProgram(vertex, fragment);
      expect(program.vertexShaderSource).toEqual(vertex);
      expect(program.fragmentShaderSource).toEqual(fragment);
      expectWebGPUPixels(await render(), white);
    });

    it("shares shader modules and pipelines between distinct binding callbacks", async function () {
      const firstBindings = jasmine
        .createSpy("first bindings")
        .and.returnValue([]);
      const secondBindings = jasmine
        .createSpy("second bindings")
        .and.returnValue([]);
      const options = {
        context,
        shareModules: true,
        vertexShaderSource: vertex,
        fragmentShaderSource: fragment,
      };
      const first = new ShaderProgram({
        ...options,
        getBindGroups: firstBindings,
      });
      const second = new ShaderProgram({
        ...options,
        getBindGroups: secondBindings,
      });
      try {
        expect(second.vertexModule).toBe(first.vertexModule);
        expect(second.fragmentModule).toBe(first.fragmentModule);
        const drawOptions = { count: 1, primitiveType: PrimitiveType.POINTS };
        const drawFirst = new DrawCommand({
          ...drawOptions,
          shaderProgram: first,
        });
        const drawSecond = new DrawCommand({
          ...drawOptions,
          shaderProgram: second,
        });
        expectWebGPUPixels(
          await readWebGPUPixels(context, () => {
            drawFirst.execute(context);
            drawSecond.execute(context);
          }),
          white,
        );
        expect(firstBindings).toHaveBeenCalledTimes(1);
        expect(secondBindings).toHaveBeenCalledTimes(1);
        expect(secondBindings.calls.first().args[0]).toBe(
          firstBindings.calls.first().args[0],
        );
      } finally {
        first.destroy();
        second.destroy();
      }
    });

    it("sets attribute indices", async function () {
      createProgram(
        `
        @vertex fn main(
          @location(3) position: vec4f,
          @location(2) normal: vec3f,
          @location(1) heat: f32,
        ) -> @builtin(position) vec4f {
          return position + vec4f(normal * heat, 0.0);
        }`,
        fragment,
      );
      vertexArray = new VertexArray({
        context,
        attributes: [
          { index: 1, value: [0.5] },
          { index: 2, value: [-2, -2, 0] },
          {
            index: 3,
            vertexBuffer: Buffer.createVertexBuffer({
              context,
              typedArray: new Float32Array([1, 1, 0.5, 1]),
            }),
            componentsPerAttribute: 4,
          },
        ],
      });
      expectWebGPUPixels(await render(), white);
    });

    for (const [name, expression, color] of [
      ["1 level function dependency", "first(vec4f(1.0))", white],
      ["2 level function dependency", "second(vec4f(1.0))", white],
      ["3 level function dependency", "third(vec4f(1.0))", white],
      ["diamond dependency", "left(right(vec4f(1.0, 1.0, 1.0, 0.5)))", white],
      [
        "diamond plus 3 level function dependency",
        "third(left(right(vec4f(1.0, 1.0, 1.0, 0.5))))",
        white,
      ],
      [
        "multiple function dependencies",
        "combined(vec4f(0.75, 0.75, 1.0, 0.5))",
        white,
      ],
      [
        "doc comment with reference to another function",
        "withComment(vec4f(1.0))",
        white,
      ],
    ]) {
      it(name, async function () {
        createProgram(
          vertex,
          `${functions}
          @fragment fn main() -> @location(0) vec4f { return ${expression}; }`,
        );
        expectWebGPUPixels(await render(), color);
      });
    }

    ["vertex", "fragment"].forEach((stage) => {
      it(`reports a ${stage} shader compilation error`, async function () {
        context.device.pushErrorScope("validation");
        try {
          const invalid = "fn broken() { return missing; }";
          createProgram(
            stage === "vertex" ? invalid : vertex,
            stage === "fragment" ? invalid : fragment,
          );
          const info = await program[`${stage}Module`].getCompilationInfo();
          expect(
            info.messages.some((message) => message.type === "error"),
          ).toBe(true);
        } finally {
          await context.device.popErrorScope();
        }
      });
    });

    it("rejects mismatched shader stage interfaces when creating the pipeline", async function () {
      createProgram(
        vertex,
        `@fragment fn main(@location(0) color: vec4f) -> @location(0) vec4f {
          return color;
        }`,
      );
      await expectAsync(render()).toBeRejectedWithError(
        /location|inter-stage/i,
      );
    });

    it("reports a circular function dependency", async function () {
      context.device.pushErrorScope("validation");
      try {
        createProgram(
          vertex,
          `
          fn first() -> f32 { return second(); }
          fn second() -> f32 { return first(); }
          @fragment fn main() -> @location(0) vec4f { return vec4f(first()); }`,
        );
        const info = await program.fragmentModule.getCompilationInfo();
        expect(info.messages.some((message) => message.type === "error")).toBe(
          true,
        );
      } finally {
        await context.device.popErrorScope();
      }
    });
  },
  "WebGPU",
);
