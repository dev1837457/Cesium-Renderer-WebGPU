import {
  Cartesian3,
  Cartesian4,
  Cartographic,
  Ellipsoid,
  EncodedCartesian3,
  Matrix4,
} from "@cesium/core";
import eyeToGeodeticDelta from "../../Source/Shaders/WebGPU/EyeToGeodeticDelta.js";
import shaderMath from "../../Source/Shaders/WebGPU/ShaderMath.js";
import windowToEye from "../../Source/Shaders/WebGPU/WindowToEye.js";
import createCamera from "../../../../Specs/createCamera.js";
import { createWebGPUContext } from "../../../../Specs/createContext.js";
import createFrameState from "../../../../Specs/createFrameState.js";
import {
  expectWebGPUPixels,
  readWebGPUPixels,
} from "../../../../Specs/webgpu.js";

function wgslFloat(value) {
  return Number(value).toExponential(9);
}

function wgslVector(vector) {
  return `vec${vector.length}f(${Array.from(vector, wgslFloat).join(", ")})`;
}

function wgslMatrix(matrix) {
  return `mat4x4f(${Matrix4.toArray(matrix).map(wgslFloat).join(", ")})`;
}

describe(
  "Renderer/BuiltinFunctions",
  function () {
    let context;

    beforeAll(async function () {
      context = await createWebGPUContext();
    });

    afterAll(function () {
      context?.destroyForSpecs();
    });

    async function expectShader(check, body = "", library = "") {
      const command = context.createViewportQuadCommand(`
        ${library}
        @fragment fn main() -> @location(0) vec4f {
          ${body}
          return vec4f(f32(${check}));
        }
      `);
      try {
        const pixels = await readWebGPUPixels(context, () =>
          command.execute(context),
        );
        expectWebGPUPixels(pixels, [255, 255, 255, 255]);
      } finally {
        command.shaderProgram.destroy();
      }
    }

    for (const size of [2, 3, 4]) {
      it(`transposes a ${size}x${size} matrix`, async function () {
        const values = Array.from({ length: size * size }, (_, i) => i + 1);
        const columns = Array.from({ length: size }, (_, i) =>
          wgslVector(values.filter((_, j) => j % size === i)),
        );
        await expectShader(
          columns
            .map((column, i) => `all(result[${i}] == ${column})`)
            .join(" && "),
          `let result = transpose(mat${size}x${size}f(${values.map(wgslFloat).join(", ")}));`,
        );
      });
    }

    it("projects a point at the near plane to the corner of the viewport", async function () {
      const camera = createCamera();
      camera.frustum.near = 1.0;
      const projection = camera.frustum.projectionMatrix;
      await expectShader(
        "all(abs(window) < vec2f(0.000001))",
        `
          let projection = ${wgslMatrix(projection)};
          let z = -1.0;
          let pointEC = vec4f(z / projection[0][0], -z / projection[1][1], z, 1.0);
          let clip = projection * pointEC;
          let window = vec2f(0.5, -0.5) * (clip.xy / clip.w) + vec2f(0.5);
        `,
      );
    });

    it("reconstructs an eye-space point from window coordinates and depth", async function () {
      const camera = createCamera();
      camera.frustum.near = 1.0;
      const projection = camera.frustum.projectionMatrix;
      const inverse = Matrix4.inverse(projection, new Matrix4());
      const point = [-1.0 / projection[0], 1.0 / projection[5], -1.0];
      await expectShader(
        `all(abs(actual - ${wgslVector(point)}) < vec3f(0.000001))`,
        `let actual = windowToEye(vec2f(0.0), 0.0, ${wgslMatrix(inverse)}, vec4f(0.0, 0.0, 1.0, 1.0), vec4f());`,
        windowToEye,
      );
    });

    it("measures the signed distance to a plane", async function () {
      await expectShader(
        "dot(vec4f(point, 1.0), plane) == 1.0",
        `
          let plane = vec4f(1.0, 0.0, 0.0, 0.0);
          let point = vec3f(1.0, 0.0, 0.0);
        `,
      );
    });

    it("measures the distance to a line", async function () {
      await expectShader(
        "lineDistance(vec2f(0.0), vec2f(1.0, 0.0), vec2f(0.5, 1.0)) == 1.0",
        "",
        shaderMath,
      );
    });

    it("forms an eye-space basis from a tangent, bitangent, and normal", async function () {
      await expectShader(
        "all(basis[0] == tangent) && all(basis[1] == bitangent) && all(basis[2] == normal)",
        `
          let tangent = vec3f(1.0, 0.0, 0.0);
          let bitangent = vec3f(0.0, 1.0, 0.0);
          let normal = vec3f(0.0, 0.0, 1.0);
          let basis = mat3x3f(tangent, bitangent, normal);
        `,
      );
    });

    it("translates high and low position components relative to the eye", async function () {
      const camera = createCamera({ offset: new Cartesian3(1.0, 2.0, 3.0) });
      const encodedCamera = EncodedCartesian3.fromCartesian(camera.positionWC);
      const encoded = EncodedCartesian3.fromCartesian(
        new Cartesian3(6.0, 5.0, 4.0),
      );
      const parts = [
        encoded.high,
        encoded.low,
        encodedCamera.high,
        encodedCamera.low,
      ];
      await expectShader(
        "all(relative == vec3f(5.0, 3.0, 1.0))",
        `let relative = translateRelativeToEye(${parts
          .map((value) => wgslVector(Cartesian3.pack(value, [])))
          .join(", ")});`,
        shaderMath,
      );
    });

    for (const [label, direction, distance, point] of [
      ["at its origin", [1, 0, 0], 0.0, [0, 0, 0]],
      ["in front of its origin", [1, 0, 0], 2.0, [2, 0, 0]],
      ["behind its origin", [0, 1, 0], -2.0, [0, -2, 0]],
    ]) {
      it(`evaluates a ray ${label}`, async function () {
        await expectShader(
          `all(vec3f(0.0) + ${wgslVector(direction)} * ${wgslFloat(distance)} == ${wgslVector(point)})`,
        );
      });
    }

    it("decodes a two-component oct-encoded direction", async function () {
      await expectShader(
        "all(abs(octDecode(vec2f(128.0)) - vec3f(0.0, 0.0, 1.0)) < vec3f(0.01))",
        "",
        shaderMath,
      );
    });

    it("decodes an oct-encoded direction packed into a scalar", async function () {
      await expectShader(
        "all(abs(octDecodePacked(32896u) - vec3f(0.0, 0.0, 1.0)) < vec3f(0.01))",
        "",
        shaderMath,
      );
    });

    it("decodes three oct-encoded directions packed into two scalars", async function () {
      await expectShader(
        `all(abs(a - vec3f(1.0, 0.0, 0.0)) < vec3f(0.01)) &&
         all(abs(b - vec3f(0.0, 1.0, 0.0)) < vec3f(0.01)) &&
         all(abs(c - vec3f(0.0, 0.0, 1.0)) < vec3f(0.01))`,
        `
          let codes = vec2u(8454016u, 8421631u);
          let a = octDecodePacked(codes.x & 65535u);
          let b = octDecodePacked(codes.y & 65535u);
          let c = octDecode(vec2f(codes >> vec2u(16u)));
        `,
        shaderMath,
      );
    });

    it("decompresses texture coordinates", async function () {
      await expectShader(
        "all(abs(unpackUV(8386559.0) - vec2f(0.4998779)) <= vec2f(0.00000005))",
        "",
        shaderMath,
      );
    });

    it("calculates cosine and sine in all four quadrants", async function () {
      await expectShader(
        "all(abs(cos(phase) - x) < vec4f(0.000001)) && all(abs(sin(phase) - y) < vec4f(0.000001))",
        `
          let phase = vec4f(1.0, 3.0, -1.0, -3.0) * 0.785398163397448;
          let x = vec4f(1.0, -1.0, 1.0, -1.0) * 0.707106781186548;
          let y = vec4f(1.0, 1.0, -1.0, -1.0) * 0.707106781186548;
        `,
      );
    });

    it("scales values within the near and far limits", async function () {
      await expectShader(
        `distanceScale(limits, 25.0) == 1.0 && distanceScale(limits, 100.0) == 1.0 &&
         distanceScale(limits, 400.0) == 0.0 && distanceScale(limits, 2500.0) == 0.0`,
        "let limits = vec4f(10.0, 1.0, 20.0, 0.0);",
        shaderMath,
      );
    });

    it("unpacks floating-point values from normalized texture channels", async function () {
      const packed = Cartesian4.packFloat(1.0);
      Cartesian4.divideByScalar(packed, 255.0, packed);
      await expectShader(
        `unpackFloat(${wgslVector(Cartesian4.pack(packed, []))}) == 1.0`,
        "",
        shaderMath,
      );
    });

    it("selects scalar and vector values without a branch", async function () {
      await expectShader(
        `select(0.0, 1.0, true) == 1.0 &&
         all(select(vec2f(0.0), vec2f(1.0), true) == vec2f(1.0)) &&
         all(select(vec3f(0.0), vec3f(1.0), true) == vec3f(1.0)) &&
         all(select(vec4f(0.0), vec4f(1.0), true) == vec4f(1.0))`,
      );
    });

    function configureGeodeticCamera() {
      const camera = createCamera({
        target: Cartesian3.fromRadians(0.3, 0.5, 0.0),
        offset: new Cartesian3(30000.0, 30000.0, 100000.0),
      });
      context.uniformState.update(createFrameState(context, camera));
      return camera;
    }

    async function expectGeodeticDelta(positionEC, expected, tolerance) {
      const { eyeToEnu, eyeCartographic, eyeEllipsoidCurvature } =
        context.uniformState;
      const enuTransform = Matrix4.fromRotationTranslation(eyeToEnu);
      const eye = wgslVector(Cartesian3.pack(eyeCartographic, []));
      const curvature = wgslVector([
        eyeEllipsoidCurvature.x,
        eyeEllipsoidCurvature.y,
      ]);
      await expectShader(
        `all(abs(delta - ${wgslVector(expected)}) <= ${wgslVector(tolerance)})`,
        `let delta = eyeToGeodeticDelta(${wgslVector(positionEC)}, ${wgslMatrix(enuTransform)}, ${eye}, ${curvature});`,
        eyeToGeodeticDelta,
      );
    }

    it("measures zero geodetic offset at the camera", async function () {
      configureGeodeticCamera();
      await expectGeodeticDelta([0, 0, 0], [0, 0, 0], [0, 0, 0]);
    });

    it("measures the geodetic offset to a nearby point", async function () {
      const camera = configureGeodeticCamera();
      const { longitude, latitude, height } = camera.positionCartographic;
      const expected = [0.0001, 0.0002, 5.0];
      const position = new Cartographic(
        longitude + expected[0],
        latitude + expected[1],
        height + expected[2],
      );
      const positionWC = Cartographic.toCartesian(position, Ellipsoid.WGS84);
      const positionEC = Matrix4.multiplyByPoint(
        camera.viewMatrix,
        positionWC,
        new Cartesian3(),
      );
      await expectGeodeticDelta(
        Cartesian3.pack(positionEC, []),
        expected,
        [0.000001, 0.000001, 0.01],
      );
    });
  },
  "WebGPU",
);
