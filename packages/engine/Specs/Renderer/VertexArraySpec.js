import { ComponentDatatype, PrimitiveType } from "@cesium/core";
import {
  Buffer,
  BufferUsage,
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
  "Renderer/VertexArray",
  function () {
    let context;

    beforeAll(async function () {
      context = await createWebGPUContext();
    });

    afterAll(function () {
      context.destroyForSpecs();
    });

    it("binds", function () {
      const positionBuffer = Buffer.createVertexBuffer({
        context: context,
        sizeInBytes: 3,
        usage: BufferUsage.STATIC_DRAW,
      });

      const attributes = [
        {
          index: 0,
          enabled: true,
          vertexBuffer: positionBuffer,
          componentsPerAttribute: 3,
          componentDatatype: ComponentDatatype.FLOAT,
          normalize: false,
          offsetInBytes: 0,
          strideInBytes: 0,
          instanceDivisor: 0,
          // tightly packed
        },
      ];

      const va = new VertexArray({
        context: context,
        attributes: attributes,
      });
      const pass = { setVertexBuffer: jasmine.createSpy("setVertexBuffer") };
      va.bind(pass);
      expect(pass.setVertexBuffer).toHaveBeenCalledTimes(va.layouts.length);
      va.destroy();
    });

    it("binds with default values", function () {
      const positionBuffer = Buffer.createVertexBuffer({
        context: context,
        sizeInBytes: 3,
        usage: BufferUsage.STATIC_DRAW,
      });

      const attributes = [
        {
          vertexBuffer: positionBuffer,
          componentsPerAttribute: 3,
        },
      ];

      const va = new VertexArray({
        context: context,
        attributes: attributes,
      });

      expect(va.numberOfAttributes).toEqual(1);
      expect(va.getAttribute(0).index).toEqual(0);
      expect(va.getAttribute(0).enabled).toEqual(true);
      expect(va.getAttribute(0).vertexBuffer).toEqual(positionBuffer);
      expect(va.getAttribute(0).componentsPerAttribute).toEqual(3);
      expect(va.getAttribute(0).componentDatatype).toEqual(
        ComponentDatatype.FLOAT,
      );
      expect(va.getAttribute(0).normalize).toEqual(false);
      expect(va.getAttribute(0).offsetInBytes).toEqual(0);
      expect(va.getAttribute(0).strideInBytes).toEqual(0);
      expect(va.getAttribute(0).instanceDivisor).toEqual(0);

      const pass = { setVertexBuffer: jasmine.createSpy("setVertexBuffer") };
      va.bind(pass);
      expect(pass.setVertexBuffer).toHaveBeenCalledTimes(va.layouts.length);
      va.destroy();
    });

    it("binds with multiple buffers", function () {
      const attributeSize = 3 * Float32Array.BYTES_PER_ELEMENT;
      const positionBuffer = Buffer.createVertexBuffer({
        context: context,
        sizeInBytes: attributeSize,
        usage: BufferUsage.STATIC_DRAW,
      });
      const normalBuffer = Buffer.createVertexBuffer({
        context: context,
        sizeInBytes: attributeSize,
        usage: BufferUsage.STATIC_DRAW,
      });

      const attributes = [
        {
          index: 0,
          vertexBuffer: positionBuffer,
          componentsPerAttribute: 3,
          componentDatatype: ComponentDatatype.FLOAT,
        },
        {
          index: 1,
          vertexBuffer: normalBuffer,
          componentsPerAttribute: 3,
          componentDatatype: ComponentDatatype.FLOAT,
        },
      ];

      const va = new VertexArray({
        context: context,
        attributes: attributes,
      });

      expect(va.numberOfAttributes).toEqual(2);
      const pass = { setVertexBuffer: jasmine.createSpy("setVertexBuffer") };
      va.bind(pass);
      expect(pass.setVertexBuffer).toHaveBeenCalledTimes(va.layouts.length);
      va.destroy();
    });

    it("binds with interleaved buffer", function () {
      const attributeSize = 3 * Float32Array.BYTES_PER_ELEMENT;
      const buffer = Buffer.createVertexBuffer({
        context: context,
        sizeInBytes: attributeSize,
        usage: BufferUsage.STATIC_DRAW,
      });

      const attributes = [
        {
          vertexBuffer: buffer,
          componentsPerAttribute: 3,
          componentDatatype: ComponentDatatype.FLOAT,
          offsetInBytes: 0,
          strideInBytes: 2 * attributeSize,
        },
        {
          vertexBuffer: buffer,
          componentsPerAttribute: 3,
          componentDatatype: ComponentDatatype.FLOAT,
          normalize: true,
          offsetInBytes: attributeSize,
          strideInBytes: 2 * attributeSize,
        },
      ];

      const va = new VertexArray({
        context: context,
        attributes: attributes,
      });

      expect(va.numberOfAttributes).toEqual(2);
      const pass = { setVertexBuffer: jasmine.createSpy("setVertexBuffer") };
      const bindings = { buffers: [], offsets: [] };
      va.bind(pass, false, bindings);
      va.bind(pass, false, bindings);
      expect(pass.setVertexBuffer).toHaveBeenCalledTimes(va.layouts.length);
      bindings.buffers.length = 0;
      va.bind(pass, false, bindings);
      expect(pass.setVertexBuffer).toHaveBeenCalledTimes(2 * va.layouts.length);
      va.destroy();
    });

    it("adds attributes", function () {
      const positionBuffer = Buffer.createVertexBuffer({
        context: context,
        sizeInBytes: 3,
        usage: BufferUsage.STATIC_DRAW,
      });

      const va = new VertexArray({
        context: context,
        attributes: [
          {
            vertexBuffer: positionBuffer,
            componentsPerAttribute: 3,
          },
        ],
      });

      expect(va.numberOfAttributes).toEqual(1);
      expect(va.getAttribute(0).index).toEqual(0);
      expect(va.getAttribute(0).enabled).toEqual(true);
      expect(va.getAttribute(0).vertexBuffer).toEqual(positionBuffer);
      expect(va.getAttribute(0).componentsPerAttribute).toEqual(3);
      expect(va.getAttribute(0).componentDatatype).toEqual(
        ComponentDatatype.FLOAT,
      );
      expect(va.getAttribute(0).normalize).toEqual(false);
      expect(va.getAttribute(0).offsetInBytes).toEqual(0);
      expect(va.getAttribute(0).strideInBytes).toEqual(0);
      expect(va.getAttribute(0).instanceDivisor).toEqual(0);

      va.destroy();
    });

    it("modifies attributes", function () {
      const buffer = Buffer.createVertexBuffer({
        context: context,
        sizeInBytes: 6,
        usage: BufferUsage.STATIC_DRAW,
      });

      const attributes = [
        {
          vertexBuffer: buffer,
          componentsPerAttribute: 3,
        },
      ];

      const va = new VertexArray({
        context: context,
        attributes: attributes,
      });

      expect(va.numberOfAttributes).toEqual(1);
      expect(va.getAttribute(0).enabled).toEqual(true);

      va.getAttribute(0).enabled = false;
      expect(va.getAttribute(0).enabled).toEqual(false);

      const pass = { setVertexBuffer: jasmine.createSpy("setVertexBuffer") };
      va.bind(pass);
      expect(pass.setVertexBuffer).toHaveBeenCalledTimes(va.layouts.length);
      va.destroy();
    });

    const constantFragmentShader = `
      @fragment fn main(@location(0) color: vec4f) -> @location(0) vec4f {
        return color;
      }
    `;

    function constantProgram(type, result) {
      return ShaderProgram.fromCache({
        context,
        vertexShaderSource: `
          struct VertexOutput {
            @builtin(position) position: vec4f,
            @location(0) color: vec4f,
          }
          @vertex fn main(@location(0) value: ${type}) -> VertexOutput {
            return VertexOutput(vec4f(0.0, 0.0, 0.0, 1.0), ${result});
          }
        `,
        fragmentShaderSource: constantFragmentShader,
      });
    }

    async function drawConstant(vertexArray, shaderProgram, expected) {
      const command = new DrawCommand({
        primitiveType: PrimitiveType.POINTS,
        shaderProgram,
        vertexArray,
        count: 1,
      });
      const pixels = await readWebGPUPixels(context, () =>
        command.execute(context),
      );
      expectWebGPUPixels(pixels, expected);
    }

    async function verifyConstant(value) {
      const size = value.length;
      const type = size === 1 ? "f32" : `vec${size}f`;
      const comparison = `value == ${type}(${value.join(", ")})`;
      const matches = size === 1 ? comparison : `all(${comparison})`;
      const program = constantProgram(
        type,
        `vec4f(select(0.0, 1.0, ${matches}))`,
      );
      const array = new VertexArray({ context, attributes: [{ value }] });
      try {
        await drawConstant(array, program, [255, 255, 255, 255]);
      } finally {
        program.destroy();
        array.destroy();
      }
    }

    it("renders with a one-component constant value", function () {
      return verifyConstant([0.5]);
    });

    it("renders with a two-component constant value", function () {
      return verifyConstant([0.5, 0.25]);
    });

    it("renders with a three-component constant value", function () {
      return verifyConstant([0.5, 0.25, 0.75]);
    });

    it("renders with a four-component constant value", function () {
      return verifyConstant([0.5, 0.25, 0.75, 1.0]);
    });

    it("renders two vertex arrays with constant values", async function () {
      const program = constantProgram("vec4f", "value");
      const red = new VertexArray({
        context,
        attributes: [{ value: [1, 0, 0, 1] }],
      });
      const green = new VertexArray({
        context,
        attributes: [{ value: [0, 1, 0, 1] }],
      });
      try {
        await drawConstant(red, program, [255, 0, 0, 255]);
        await drawConstant(green, program, [0, 255, 0, 255]);
      } finally {
        program.destroy();
        red.destroy();
        green.destroy();
      }
    });

    it("destroys", function () {
      const va = new VertexArray({
        context: context,
        attributes: [
          {
            vertexBuffer: Buffer.createVertexBuffer({
              context: context,
              sizeInBytes: new Float32Array([0, 0, 0, 1]).byteLength,
              usage: BufferUsage.STATIC_DRAW,
            }),
            componentsPerAttribute: 4,
          },
        ],
      });

      expect(va.isDestroyed()).toEqual(false);
      va.destroy();
      expect(va.isDestroyed()).toEqual(true);
    });

    it("fails to create (missing vertexBuffer and value)", function () {
      const attributes = [
        {
          componentsPerAttribute: 3,
        },
      ];

      expect(function () {
        return new VertexArray({
          context: context,
          attributes: attributes,
        });
      }).toThrowDeveloperError();
    });

    it("fails to create (provides both vertexBuffer and value)", function () {
      const buffer = Buffer.createVertexBuffer({
        context: context,
        sizeInBytes: 3,
        usage: BufferUsage.STATIC_DRAW,
      });

      const attributes = [
        {
          vertexBuffer: buffer,
          value: [1, 2, 3],
          componentsPerAttribute: 3,
        },
      ];

      expect(function () {
        return new VertexArray({
          context: context,
          attributes: attributes,
        });
      }).toThrowDeveloperError();
    });

    it("fails to create with duplicate indices", function () {
      const buffer = Buffer.createVertexBuffer({
        context: context,
        sizeInBytes: 1,
        usage: BufferUsage.STATIC_DRAW,
      });

      const attributes = [
        {
          index: 1,
          vertexBuffer: buffer,
          componentsPerAttribute: 1,
        },
        {
          index: 1,
          vertexBuffer: buffer,
          componentsPerAttribute: 1,
        },
      ];

      expect(function () {
        return new VertexArray({
          context: context,
          attributes: attributes,
        });
      }).toThrowDeveloperError();
    });

    it("fails to create (componentsPerAttribute missing)", function () {
      const buffer = Buffer.createVertexBuffer({
        context: context,
        sizeInBytes: 3,
        usage: BufferUsage.STATIC_DRAW,
      });

      const attributes = [
        {
          vertexBuffer: buffer,
        },
      ];

      expect(function () {
        return new VertexArray({
          context: context,
          attributes: attributes,
        });
      }).toThrowDeveloperError();
    });

    it("fails to create (componentsPerAttribute < 1)", function () {
      const attributes = [
        {
          componentsPerAttribute: 0,
        },
      ];

      expect(function () {
        return new VertexArray({
          context: context,
          attributes: attributes,
        });
      }).toThrowDeveloperError();
    });

    it("fails to create (componentsPerAttribute > 4)", function () {
      const attributes = [
        {
          componentsPerAttribute: 5,
        },
      ];

      expect(function () {
        return new VertexArray({
          context: context,
          attributes: attributes,
        });
      }).toThrowDeveloperError();
    });

    it("fails to create (value.length < 1)", function () {
      const attributes = [
        {
          value: [],
        },
      ];

      expect(function () {
        return new VertexArray({
          context: context,
          attributes: attributes,
        });
      }).toThrowDeveloperError();
    });

    it("fails to create (value.length > 4)", function () {
      const attributes = [
        {
          value: [1.0, 2.0, 3.0, 4.0, 5.0],
        },
      ];

      expect(function () {
        return new VertexArray({
          context: context,
          attributes: attributes,
        });
      }).toThrowDeveloperError();
    });

    it("fails to create (componentDatatype)", function () {
      const buffer = Buffer.createVertexBuffer({
        context: context,
        sizeInBytes: 3,
        usage: BufferUsage.STATIC_DRAW,
      });

      const attributes = [
        {
          vertexBuffer: buffer,
          componentsPerAttribute: 3,
          componentDatatype: "invalid component datatype",
        },
      ];

      expect(function () {
        return new VertexArray({
          context: context,
          attributes: attributes,
        });
      }).toThrowDeveloperError();
    });

    it("fails to create (strideInBytes)", function () {
      const buffer = Buffer.createVertexBuffer({
        context: context,
        sizeInBytes: 3,
        usage: BufferUsage.STATIC_DRAW,
      });

      const attributes = [
        {
          vertexBuffer: buffer,
          componentsPerAttribute: 3,
          strideInBytes: context.device.limits.maxVertexBufferArrayStride + 4,
        },
      ];

      expect(function () {
        return new VertexArray({
          context: context,
          attributes: attributes,
        });
      }).toThrowDeveloperError();
    });

    it("fails to get attribute", function () {
      const attributes = [
        {
          value: [0.0, 0.0, 0.0],
          componentsPerAttribute: 3,
        },
      ];

      const va = new VertexArray({
        context: context,
        attributes: attributes,
      });

      expect(function () {
        return va.getAttribute();
      }).toThrowDeveloperError();
    });

    it("fails to destroy", function () {
      const attributes = [
        {
          value: [0.0, 0.0, 0.0],
          componentsPerAttribute: 3,
        },
      ];

      const va = new VertexArray({
        context: context,
        attributes: attributes,
      });

      va.destroy();

      expect(function () {
        va.destroy();
      }).toThrowDeveloperError();
    });

    it("throws when there is no context", function () {
      expect(function () {
        return new VertexArray();
      }).toThrowDeveloperError();
    });

    it("throws if instanceDivisor is less than zero", function () {
      const buffer = Buffer.createVertexBuffer({
        context: context,
        sizeInBytes: 3,
        usage: BufferUsage.STATIC_DRAW,
      });

      const attributes = [
        {
          vertexBuffer: buffer,
          componentsPerAttribute: 3,
          instanceDivisor: -1,
        },
      ];

      expect(function () {
        return new VertexArray({
          context: context,
          attributes: attributes,
        });
      }).toThrowDeveloperError();
    });

    it("allows an instanced attribute at shader location zero", function () {
      const buffer = Buffer.createVertexBuffer({
        context,
        typedArray: new Float32Array([1.0, 2.0, 3.0]),
        usage: BufferUsage.STATIC_DRAW,
      });
      const array = new VertexArray({
        context,
        attributes: [
          {
            index: 0,
            vertexBuffer: buffer,
            componentsPerAttribute: 3,
            instanceDivisor: 1,
          },
        ],
      });
      expect(array.layouts[0].stepMode).toBe("instance");
      expect(array.layouts[0].attributes[0].shaderLocation).toBe(0);
      array.destroy();
    });

    it("throws if an attribute has an instanceDivisor and is not backed by a buffer", function () {
      const buffer = Buffer.createVertexBuffer({
        context: context,
        sizeInBytes: 3,
        usage: BufferUsage.STATIC_DRAW,
      });

      const attributes = [
        {
          index: 0,
          vertexBuffer: buffer,
          componentsPerAttribute: 3,
        },
        {
          index: 1,
          value: [0.0, 0.0, 1.0],
          componentsPerAttribute: 3,
          instanceDivisor: 1,
        },
      ];

      expect(function () {
        return new VertexArray({
          context: context,
          attributes: attributes,
        });
      }).toThrowDeveloperError();
    });
  },
  "WebGL",
);
