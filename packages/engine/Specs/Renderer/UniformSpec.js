import {
  Cartesian2,
  Cartesian3,
  Cartesian4,
  Color,
  Matrix2,
  Matrix3,
  Matrix4,
} from "@cesium/core";
import { createWebGPUContext } from "../../../../Specs/createContext.js";
import {
  expectWebGPUPixels,
  readWebGPUPixels,
} from "../../../../Specs/webgpu.js";
import {
  getUniformLayout,
  packUniformValue,
} from "../../Source/Scene/Model/CustomShaderUniforms.js";

const white = [255, 255, 255, 255];

function checkValue(expression, expected, layout) {
  const { type, rows, columns } = layout;
  const scalar =
    type.endsWith("i32>") || type === "i32"
      ? "i"
      : type.endsWith("u32>") || type === "u32"
        ? "u"
        : "f";
  const literal = (value) => `${Number(value)}${scalar}`;
  if (columns > 1) {
    return Array.from({ length: columns }, (_, column) => {
      const components = expected.slice(column * rows, (column + 1) * rows);
      return `all(${expression}[${column}] == vec${rows}f(${components.map(literal).join(", ")}))`;
    }).join(" && ");
  }
  if (rows === 1) {
    return `${expression} == ${literal(expected[0])}`;
  }
  return `all(${expression} == ${type}(${expected.map(literal).join(", ")}))`;
}

describe(
  "Renderer/Uniform",
  function () {
    let context;

    beforeAll(async function () {
      context = await createWebGPUContext();
    });

    afterAll(function () {
      context?.destroyForSpecs();
    });

    async function renderUniform(declarations, check, getData) {
      const command = context.createViewportQuadCommand(
        `
        ${declarations}
        @fragment fn main() -> @location(0) vec4f {
          return select(vec4f(1.0, 0.0, 0.0, 1.0), vec4f(1.0), ${check});
        }`,
        {
          uniformMap: { getData },
          uniformBinding: (uniforms) => uniforms.getData(),
          bindingKey: "uniform-layout-spec",
        },
      );
      try {
        return await readWebGPUPixels(context, () => command.execute(context));
      } finally {
        command.shaderProgram.destroy();
      }
    }

    const specimens = [
      ["float", "float", 1, [1], 0.25, [0.25]],
      [
        "vec2",
        "vec2",
        new Cartesian2(0.25, 0.5),
        [0.25, 0.5],
        new Cartesian2(1, 2),
        [1, 2],
      ],
      [
        "vec3 (Cartesian3)",
        "vec3",
        new Cartesian3(0.25, 0.5, 0.75),
        [0.25, 0.5, 0.75],
        new Cartesian3(1, 2, 3),
        [1, 2, 3],
      ],
      [
        "vec3 (Color)",
        "vec3",
        new Color(0.25, 0.5, 0.75, 1),
        [0.25, 0.5, 0.75],
        Color.BLUE,
        [0, 0, 1],
      ],
      [
        "vec4 (Cartesian4)",
        "vec4",
        new Cartesian4(0.25, 0.5, 0.75, 1),
        [0.25, 0.5, 0.75, 1],
        new Cartesian4(1, 2, 3, 4),
        [1, 2, 3, 4],
      ],
      [
        "vec4 (Color)",
        "vec4",
        new Color(0.25, 0.5, 0.75, 1),
        [0.25, 0.5, 0.75, 1],
        Color.BLUE,
        [0, 0, 1, 1],
      ],
      ["int", "int", -3, [-3], 5, [5]],
      [
        "ivec2",
        "ivec2",
        new Cartesian2(-1, 2),
        [-1, 2],
        new Cartesian2(3, -4),
        [3, -4],
      ],
      [
        "ivec3",
        "ivec3",
        new Cartesian3(-1, 2, 3),
        [-1, 2, 3],
        new Cartesian3(4, -5, 6),
        [4, -5, 6],
      ],
      [
        "ivec4",
        "ivec4",
        new Cartesian4(-1, 2, 3, 4),
        [-1, 2, 3, 4],
        new Cartesian4(5, -6, 7, 8),
        [5, -6, 7, 8],
      ],
      ["bool", "bool", true, [1], false, [0]],
      ["bvec2", "bvec2", [true, false], [1, 0], [false, true], [0, 1]],
      [
        "bvec3",
        "bvec3",
        [true, false, true],
        [1, 0, 1],
        [false, true, false],
        [0, 1, 0],
      ],
      [
        "bvec4",
        "bvec4",
        [true, false, true, false],
        [1, 0, 1, 0],
        [false, true, false, true],
        [0, 1, 0, 1],
      ],
      [
        "mat2",
        "mat2",
        new Matrix2(1, 2, 3, 4),
        [1, 3, 2, 4],
        Matrix2.IDENTITY,
        [1, 0, 0, 1],
      ],
      [
        "mat3",
        "mat3",
        new Matrix3(1, 2, 3, 4, 5, 6, 7, 8, 9),
        [1, 4, 7, 2, 5, 8, 3, 6, 9],
        Matrix3.IDENTITY,
        [1, 0, 0, 0, 1, 0, 0, 0, 1],
      ],
      [
        "mat4",
        "mat4",
        new Matrix4(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16),
        [1, 5, 9, 13, 2, 6, 10, 14, 3, 7, 11, 15, 4, 8, 12, 16],
        Matrix4.IDENTITY,
        [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
      ],
    ];

    specimens.forEach(
      ([name, type, first, expectedFirst, second, expectedSecond]) => {
        const layout = getUniformLayout(type);
        const columnStride = layout.rows === 3 ? 4 : layout.rows;
        const stride = Math.ceil((layout.columns * columnStride) / 4) * 4;

        function getData(array) {
          return () => {
            const values = new Float32Array(stride * (array ? 2 : 1));
            const signed = new Int32Array(values.buffer);
            const unsigned = new Uint32Array(values.buffer);
            packUniformValue(
              first,
              { ...layout, type, columnStride, offset: 0 },
              values,
              signed,
              unsigned,
            );
            if (array) {
              packUniformValue(
                second,
                { ...layout, type, columnStride, offset: stride },
                values,
                signed,
                unsigned,
              );
            }
            return values;
          };
        }

        it(`sets ${name} uniform`, async function () {
          const declarations = `@group(0) @binding(0) var<uniform> value: ${layout.type};`;
          expectWebGPUPixels(
            await renderUniform(
              declarations,
              checkValue("value", expectedFirst, layout),
              getData(false),
            ),
            white,
          );
        });

        it(`sets ${name} uniform array`, async function () {
          const declarations = `
          struct Element { @align(16) value: ${layout.type}, }
          @group(0) @binding(0) var<uniform> values: array<Element, 2>;`;
          const firstCheck = checkValue(
            "values[0].value",
            expectedFirst,
            layout,
          );
          const secondCheck = checkValue(
            "values[1].value",
            expectedSecond,
            layout,
          );
          expectWebGPUPixels(
            await renderUniform(
              declarations,
              `${firstCheck} && ${secondCheck}`,
              getData(true),
            ),
            white,
          );
        });
      },
    );

    it("sets a struct uniform", async function () {
      const declarations = `
        struct Material { color: vec3f, alpha: f32, }
        @group(0) @binding(0) var<uniform> material: Material;`;
      const check =
        "all(material.color == vec3f(0.25, 0.5, 0.75)) && material.alpha == 1.0";
      expectWebGPUPixels(
        await renderUniform(
          declarations,
          check,
          () => new Float32Array([0.25, 0.5, 0.75, 1.0]),
        ),
        white,
      );
    });
  },
  "WebGPU",
);
