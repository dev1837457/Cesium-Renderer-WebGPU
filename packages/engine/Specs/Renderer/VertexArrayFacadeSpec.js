import { ComponentDatatype, IndexDatatype } from "@cesium/core";
import { Buffer, BufferUsage, VertexArrayFacade } from "../../index.js";
import { createWebGPUContext } from "../../../../Specs/createContext.js";

describe(
  "Renderer/VertexArrayFacade",
  function () {
    let context;

    beforeAll(async function () {
      context = await createWebGPUContext();
    });

    afterAll(function () {
      context.destroyForSpecs();
    });

    it("creates a vertex array with static floats", function () {
      const positionIndex = 0;
      const vaf = new VertexArrayFacade(
        context,
        [
          {
            index: positionIndex,
            componentsPerAttribute: 3,
            componentDatatype: ComponentDatatype.FLOAT,
            usage: BufferUsage.STATIC_DRAW,
          },
        ],
        1,
      );

      const writer = vaf.writers[positionIndex];
      expect(writer).toBeDefined();

      writer(0, 1.0, 2.0, 3.0); // Write [1.0, 2.0, 3.0] at index zero.
      vaf.commit(); // Commit writes

      expect(vaf.va[0].va.getAttribute(0).vertexBuffer).toBeDefined();
      expect(vaf.va[0].va.getAttribute(0).vertexBuffer.sizeInBytes).toEqual(
        1 * 3 * 4,
      );
      expect(vaf.va[0].va.getAttribute(0).vertexBuffer.usage).toEqual(
        BufferUsage.STATIC_DRAW,
      );
      expect(vaf.va[0].va.getAttribute(0).componentsPerAttribute).toEqual(3);
      expect(vaf.va[0].va.getAttribute(0).componentDatatype).toEqual(
        ComponentDatatype.FLOAT,
      );
      expect(vaf.va[0].va.getAttribute(0).offsetInBytes).toEqual(0);
      expect(vaf.va[0].va.getAttribute(0).strideInBytes).toEqual(3 * 4);
    });

    it("resizes a vertex array with static floats", function () {
      const positionIndex = 0;
      const vaf = new VertexArrayFacade(
        context,
        [
          {
            index: positionIndex,
            componentsPerAttribute: 3,
            componentDatatype: ComponentDatatype.FLOAT,
            usage: BufferUsage.STATIC_DRAW,
          },
        ],
        1,
      );

      const writer = vaf.writers[positionIndex];
      expect(writer).toBeDefined();

      writer(0, 1.0, 2.0, 3.0); // Write [1.0, 2.0, 3.0] at index zero.

      vaf.resize(2); // Two vertices
      writer(1, 1.0, 2.0, 3.0); // Write [4.0, 5.0, 6.0] at index one.
      vaf.commit(); // Commit writes

      expect(vaf.va[0].va.getAttribute(0).vertexBuffer).toBeDefined();
      expect(vaf.va[0].va.getAttribute(0).vertexBuffer.sizeInBytes).toEqual(
        2 * 3 * 4,
      );
      expect(vaf.va[0].va.getAttribute(0).vertexBuffer.usage).toEqual(
        BufferUsage.STATIC_DRAW,
      );
      expect(vaf.va[0].va.getAttribute(0).componentsPerAttribute).toEqual(3);
      expect(vaf.va[0].va.getAttribute(0).componentDatatype).toEqual(
        ComponentDatatype.FLOAT,
      );
      expect(vaf.va[0].va.getAttribute(0).offsetInBytes).toEqual(0);
      expect(vaf.va[0].va.getAttribute(0).strideInBytes).toEqual(3 * 4);
    });

    it("creates a vertex array with static floats and unsigned bytes", function () {
      const positionIndex = 0;
      const colorIndex = 2;
      const vaf = new VertexArrayFacade(
        context,
        [
          {
            index: positionIndex,
            componentsPerAttribute: 3,
            componentDatatype: ComponentDatatype.FLOAT,
            usage: BufferUsage.STATIC_DRAW,
          },
          {
            index: colorIndex,
            componentsPerAttribute: 4,
            componentDatatype: ComponentDatatype.UNSIGNED_BYTE,
            usage: BufferUsage.STATIC_DRAW,
          },
        ],
        1,
      );

      const positionWriter = vaf.writers[positionIndex];
      const colorWriter = vaf.writers[colorIndex];

      expect(positionWriter).toBeDefined();
      expect(colorWriter).toBeDefined();

      positionWriter(0, 1.0, 2.0, 3.0); // Write position [1.0, 2.0, 3.0] at index zero.
      colorWriter(0, 0, 255, 0, 255); // Write color [0, 255, 0, 255] at index zero.
      vaf.commit(); // Commit writes

      // Position attribute
      expect(vaf.va[0].va.getAttribute(0).vertexBuffer).toBeDefined();
      expect(vaf.va[0].va.getAttribute(0).vertexBuffer.sizeInBytes).toEqual(
        1 * (3 * 4 + 4 * 1),
      );
      expect(vaf.va[0].va.getAttribute(0).vertexBuffer.usage).toEqual(
        BufferUsage.STATIC_DRAW,
      );
      expect(vaf.va[0].va.getAttribute(0).componentsPerAttribute).toEqual(3);
      expect(vaf.va[0].va.getAttribute(0).componentDatatype).toEqual(
        ComponentDatatype.FLOAT,
      );
      expect(vaf.va[0].va.getAttribute(0).offsetInBytes).toEqual(0);
      expect(vaf.va[0].va.getAttribute(0).strideInBytes).toEqual(3 * 4 + 4 * 1);

      // Color attribute
      expect(vaf.va[0].va.getAttribute(1).vertexBuffer).toEqual(
        vaf.va[0].va.getAttribute(0).vertexBuffer,
      );
      expect(vaf.va[0].va.getAttribute(1).componentsPerAttribute).toEqual(4);
      expect(vaf.va[0].va.getAttribute(1).componentDatatype).toEqual(
        ComponentDatatype.UNSIGNED_BYTE,
      );
      expect(vaf.va[0].va.getAttribute(1).offsetInBytes).toEqual(3 * 4);
      expect(vaf.va[0].va.getAttribute(1).strideInBytes).toEqual(
        vaf.va[0].va.getAttribute(0).strideInBytes,
      );
    });

    it("creates a vertex array with static and dynamic attributes", function () {
      const positionIndex = 0;
      const txCoordIndex = 2;
      const vaf = new VertexArrayFacade(
        context,
        [
          {
            index: positionIndex,
            componentsPerAttribute: 3,
            componentDatatype: ComponentDatatype.FLOAT,
            usage: BufferUsage.STATIC_DRAW,
          },
          {
            index: txCoordIndex,
            componentsPerAttribute: 2,
            componentDatatype: ComponentDatatype.UNSIGNED_SHORT,
            usage: BufferUsage.DYNAMIC_DRAW,
            normalize: true,
          },
        ],
        1,
      );

      const positionWriter = vaf.writers[positionIndex];
      const txCoordWriter = vaf.writers[txCoordIndex];

      expect(positionWriter).toBeDefined();
      expect(txCoordWriter).toBeDefined();

      positionWriter(0, 1.0, 2.0, 3.0);
      txCoordWriter(0, 32 * 1024, 64 * 1024);
      vaf.commit();

      // Position attribute
      expect(vaf.va[0].va.getAttribute(0).vertexBuffer).toBeDefined();
      expect(vaf.va[0].va.getAttribute(0).vertexBuffer.sizeInBytes).toEqual(
        1 * (3 * 4),
      );
      expect(vaf.va[0].va.getAttribute(0).vertexBuffer.usage).toEqual(
        BufferUsage.STATIC_DRAW,
      );
      expect(vaf.va[0].va.getAttribute(0).componentsPerAttribute).toEqual(3);
      expect(vaf.va[0].va.getAttribute(0).componentDatatype).toEqual(
        ComponentDatatype.FLOAT,
      );
      expect(vaf.va[0].va.getAttribute(0).offsetInBytes).toEqual(0);
      expect(vaf.va[0].va.getAttribute(0).strideInBytes).toEqual(3 * 4);

      // Texture coordinate attribute
      expect(vaf.va[0].va.getAttribute(1).vertexBuffer).toBeDefined();
      expect(vaf.va[0].va.getAttribute(1).vertexBuffer.sizeInBytes).toEqual(
        1 * (2 * 2),
      );
      expect(vaf.va[0].va.getAttribute(1).vertexBuffer.usage).toEqual(
        BufferUsage.DYNAMIC_DRAW,
      );
      expect(vaf.va[0].va.getAttribute(1).componentsPerAttribute).toEqual(2);
      expect(vaf.va[0].va.getAttribute(1).componentDatatype).toEqual(
        ComponentDatatype.UNSIGNED_SHORT,
      );
      expect(vaf.va[0].va.getAttribute(1).offsetInBytes).toEqual(0);
      expect(vaf.va[0].va.getAttribute(1).strideInBytes).toEqual(2 * 2);
    });

    it("uploads nearby sub-commit ranges without changing their intervening vertices", async function () {
      const vaf = new VertexArrayFacade(
        context,
        [
          {
            index: 0,
            componentsPerAttribute: 1,
            usage: BufferUsage.STREAM_DRAW,
          },
        ],
        5,
      );
      try {
        const write = vaf.writers[0];
        for (let i = 0; i < 5; i++) {
          write(i, i);
        }
        vaf.commit();

        write(3, 20);
        vaf.subCommit(3, 1);
        write(1, 10);
        vaf.subCommit(1, 1);
        vaf.endSubCommits();

        const vertices = new Float32Array(5);
        await vaf.va[0].va.getAttribute(0).vertexBuffer.getBufferData(vertices);
        expect(Array.from(vertices)).toEqual([0, 10, 2, 20, 4]);
      } finally {
        vaf.destroy();
      }
    });

    it("merges scattered edits in byte order without uploading distant gaps", async function () {
      const vaf = new VertexArrayFacade(
        context,
        [{ componentsPerAttribute: 1 }],
        1024,
      );
      try {
        const write = vaf.writers[0];
        write(400, 42);
        vaf.commit();
        const buffer = vaf.va[0].va.getAttribute(0).vertexBuffer;
        const upload = spyOn(buffer, "copyFromArrayView").and.callThrough();
        for (const index of [801, 1, 800, 3, 801]) {
          write(index, index + 1);
          vaf.subCommit(index, 1);
        }
        vaf.endSubCommits();
        expect(
          upload.calls
            .allArgs()
            .map(([data, offset]) => [offset, data.byteLength]),
        ).toEqual([
          [4, 12],
          [3200, 8],
        ]);
        const values = new Float32Array(1024);
        await buffer.getBufferData(values);
        expect([
          values[1],
          values[3],
          values[400],
          values[800],
          values[801],
        ]).toEqual([2, 4, 42, 801, 802]);
      } finally {
        vaf.destroy();
      }
    });

    it("avoids padding small edits but batches a long run of sparse changes", function () {
      const vaf = new VertexArrayFacade(
        context,
        [{ componentsPerAttribute: 1 }],
        16000,
      );
      try {
        const write = vaf.writers[0];
        write(0, 1);
        vaf.commit();
        const buffer = vaf.va[0].va.getAttribute(0).vertexBuffer;
        const upload = spyOn(buffer, "copyFromArrayView").and.callThrough();
        for (const i of [0, 100]) {
          write(i, 2);
          vaf.subCommit(i, 1);
        }
        vaf.endSubCommits();
        expect(upload.calls.allArgs().map(([a]) => a.byteLength)).toEqual([
          4, 4,
        ]);
        upload.calls.reset();
        for (let i = 0; i < 100; i++) {
          write(i * 100, 3);
          vaf.subCommit(i * 100, 1);
        }
        vaf.endSubCommits();
        expect(upload).toHaveBeenCalledTimes(1);
      } finally {
        vaf.destroy();
      }
    });

    it("scatters sparse overlapping edits and reuses scratch storage", async function () {
      const vaf = new VertexArrayFacade(
        context,
        [{ componentsPerAttribute: 2 }],
        32768,
        false,
        true,
      );
      const previous = context.gpuSparseUpdates;
      context.gpuSparseUpdates = true;
      try {
        const write = vaf.writers[0];
        write(10, 9, 8);
        vaf.commit();
        const buffer = vaf.va[0].va.getAttribute(0).vertexBuffer;
        const upload = spyOn(buffer, "copyFromArrayView").and.callThrough();
        for (let frame = 0; frame < 2; ++frame) {
          for (let i = 511; i >= 0; --i) {
            write(i * 64, i + frame, -i);
            vaf.subCommit(i * 64, 2);
            vaf.subCommit(i * 64 + 1, 1);
          }
          vaf.endSubCommits();
          const values = new Float32Array(65536);
          await buffer.getBufferData(values);
          expect(Array.from(values.slice(20, 22))).toEqual([9, 8]);
          for (let i = 0; i < 512; ++i) {
            expect(values[i * 128]).toEqual(i + frame);
            expect(values[i * 128 + 1]).toEqual(-i);
          }
        }
        expect(upload).not.toHaveBeenCalled();
        write(10, 3, 4);
        vaf.subCommit(10, 1);
        vaf.endSubCommits();
        expect(upload).toHaveBeenCalledTimes(1);
      } finally {
        context.gpuSparseUpdates = previous;
        vaf.destroy();
      }
    });

    it("aligns byte attributes and preserves the prefix when resizing without a write", async function () {
      const vaf = new VertexArrayFacade(
        context,
        [
          {
            componentsPerAttribute: 2,
            componentDatatype: ComponentDatatype.UNSIGNED_BYTE,
          },
        ],
        2,
      );
      try {
        vaf.writers[0](0, 10, 20);
        vaf.commit();
        vaf.writers[0](1, 30, 40);
        vaf.subCommit(1, 1);
        vaf.endSubCommits();
        vaf.resize(3);
        vaf.commit();
        const attribute = vaf.va[0].va.getAttribute(0);
        expect(attribute.strideInBytes).toBe(4);
        const bytes = new Uint8Array(12);
        await attribute.vertexBuffer.getBufferData(bytes);
        expect(Array.from(bytes)).toEqual([
          10, 20, 0, 0, 30, 40, 0, 0, 0, 0, 0, 0,
        ]);
        vaf.resize(1);
        vaf.commit();
        await vaf.va[0].va
          .getAttribute(0)
          .vertexBuffer.getBufferData(bytes.subarray(0, 4));
        expect(Array.from(bytes.subarray(0, 4))).toEqual([10, 20, 0, 0]);
      } finally {
        vaf.destroy();
      }
    });

    it("batches small instance streams with distinct offsets and resets them on abort", function () {
      const vaf = new VertexArrayFacade(
        context,
        [
          {
            componentsPerAttribute: 2,
            usage: BufferUsage.STREAM_DRAW,
          },
        ],
        1,
        true,
      );
      const pass = { setVertexBuffer: jasmine.createSpy("setVertexBuffer") };
      const bindings = { buffers: [], offsets: [] };
      try {
        vaf.writers[0](0, 1, 2);
        vaf.commit();
        const va = vaf.va[0].va;
        context.beginFrame();
        va.bind(pass, false, bindings);
        context.abortFrame();
        const write = spyOn(
          context.device.queue,
          "writeBuffer",
        ).and.callThrough();
        context.beginFrame();
        va.bind(pass, false);
        vaf.writers[0](0, 3, 4);
        vaf.subCommit(0, 1);
        vaf.endSubCommits();
        va.bind(pass, false, bindings);
        context.endFrame();
        expect(
          pass.setVertexBuffer.calls.allArgs().map((args) => args[2]),
        ).toEqual([0, 0, 8]);
        expect(write.calls.count()).toBe(1);
        const [buffer, , bytes, , length] = write.calls.first().args;
        expect(buffer).toBe(bindings.buffers[0]);
        expect(length).toBe(16);
        expect(Array.from(new Float32Array(bytes.buffer, 0, 4))).toEqual([
          1, 2, 3, 4,
        ]);
      } finally {
        context.abortFrame();
        vaf.destroy();
      }
    });

    it("preserves the last full quad chunk at the index limit", function () {
      const count = 65532;
      const vaf = new VertexArrayFacade(
        context,
        [{ componentsPerAttribute: 1 }],
        count,
      );
      const indices = Buffer.createIndexBuffer({
        context,
        indexDatatype: IndexDatatype.UNSIGNED_SHORT,
        sizeInBytes: count * 3,
      });
      try {
        vaf.writers[0](0, 1);
        vaf.commit(indices);
        expect(vaf.va.length).toBe(1);
        expect(vaf.va[0].indicesCount).toBe(indices.numberOfIndices);
      } finally {
        vaf.destroy();
        if (!indices.isDestroyed()) {
          indices.destroy();
        }
      }
    });

    it("handles empty and resized streams on both sides of the pooling threshold", async function () {
      const vaf = new VertexArrayFacade(
        context,
        [
          {
            componentsPerAttribute: 2,
            usage: BufferUsage.STREAM_DRAW,
          },
        ],
        0,
        true,
      );
      try {
        vaf.commit();
        expect(vaf.va.length).toBe(0);
        vaf.resize(32);
        vaf.writers[0](0, 5, 6);
        vaf.commit();
        expect(vaf.va[0].va.getAttribute(0).instanceData.byteLength).toBe(256);
        vaf.resize(33);
        vaf.commit();
        const buffer = vaf.va[0].va.getAttribute(0).vertexBuffer;
        const data = new Float32Array(2);
        await buffer.getBufferData(data);
        expect(Array.from(data)).toEqual([5, 6]);
        vaf.resize(1);
        vaf.commit();
        expect(buffer.isDestroyed()).toBeTrue();
        expect(vaf.va[0].va.getAttribute(0).instanceData.byteLength).toBe(8);
      } finally {
        vaf.destroy();
      }
    });

    it("sub-commits", function () {
      const positionIndex = 0;
      const temperatureIndex = 2;
      const vaf = new VertexArrayFacade(
        context,
        [
          {
            index: positionIndex,
            componentsPerAttribute: 3,
            componentDatatype: ComponentDatatype.FLOAT,
            usage: BufferUsage.STATIC_DRAW,
          },
          {
            index: temperatureIndex,
            componentsPerAttribute: 1,
            componentDatatype: ComponentDatatype.FLOAT,
            usage: BufferUsage.STREAM_DRAW,
          },
        ],
        2,
      );

      const positionWriter = vaf.writers[positionIndex];
      const temperatureWriter = vaf.writers[temperatureIndex];

      expect(positionWriter).toBeDefined();
      expect(temperatureWriter).toBeDefined();

      positionWriter(0, 1.0, 2.0, 3.0);
      temperatureWriter(0, 98.6);
      positionWriter(1, 7.0, 8.0, 9.0);
      temperatureWriter(1, 32.0);
      vaf.commit();

      // Rewrite all vertices
      positionWriter(0, 10.0, 20.0, 30.0);
      temperatureWriter(0, 37.0);
      positionWriter(1, 70.0, 80.0, 90.0);
      temperatureWriter(1, 0.0);
      vaf.commit();

      // Sub-commit to just one vertex
      temperatureWriter(1, 212.0);
      vaf.subCommit(1, 1);
      vaf.endSubCommits();

      // Position attribute
      expect(vaf.va[0].va.getAttribute(1).vertexBuffer).toBeDefined();
      expect(vaf.va[0].va.getAttribute(1).vertexBuffer.sizeInBytes).toEqual(
        2 * (3 * 4),
      );
      expect(vaf.va[0].va.getAttribute(1).vertexBuffer.usage).toEqual(
        BufferUsage.STATIC_DRAW,
      );
      expect(vaf.va[0].va.getAttribute(1).componentsPerAttribute).toEqual(3);
      expect(vaf.va[0].va.getAttribute(1).componentDatatype).toEqual(
        ComponentDatatype.FLOAT,
      );
      expect(vaf.va[0].va.getAttribute(1).offsetInBytes).toEqual(0);
      expect(vaf.va[0].va.getAttribute(1).strideInBytes).toEqual(3 * 4);

      // Temperature attribute
      expect(vaf.va[0].va.getAttribute(0).vertexBuffer).toBeDefined();
      expect(vaf.va[0].va.getAttribute(0).vertexBuffer.sizeInBytes).toEqual(
        2 * 4,
      );
      expect(vaf.va[0].va.getAttribute(0).vertexBuffer.usage).toEqual(
        BufferUsage.STREAM_DRAW,
      );
      expect(vaf.va[0].va.getAttribute(0).componentsPerAttribute).toEqual(1);
      expect(vaf.va[0].va.getAttribute(0).componentDatatype).toEqual(
        ComponentDatatype.FLOAT,
      );
      expect(vaf.va[0].va.getAttribute(0).offsetInBytes).toEqual(0);
      expect(vaf.va[0].va.getAttribute(0).strideInBytes).toEqual(1 * 4);
    });

    it("destroys previous vertex buffers when number of vertices grows", function () {
      const positionIndex = 0;
      const vaf = new VertexArrayFacade(
        context,
        [
          {
            index: positionIndex,
            componentsPerAttribute: 3,
            componentDatatype: ComponentDatatype.FLOAT,
            usage: BufferUsage.STATIC_DRAW,
          },
        ],
        1,
      );

      const writer = vaf.writers[positionIndex];
      expect(writer).toBeDefined();

      writer(0, 1.0, 2.0, 3.0); // Write [1.0, 2.0, 3.0] at index zero.
      vaf.commit(); // Commit writes

      // Grab the vertex buffer
      const vbBeforeResize = vaf.va[0].va.getAttribute(0).vertexBuffer;

      vaf.resize(2); // Two vertices
      writer(1, 1.0, 2.0, 3.0); // Write [4.0, 5.0, 6.0] at index one.
      vaf.commit(); // Commit writes

      expect(vbBeforeResize.isDestroyed()).toBe(true);
      expect(vaf.va[0].va.getAttribute(0).vertexBuffer).not.toBe(
        vbBeforeResize,
      );
    });

    it("is not initially destroyed", function () {
      const positionIndex = 0;
      const vaf = new VertexArrayFacade(
        context,
        [
          {
            index: positionIndex,
            componentsPerAttribute: 3,
            componentDatatype: ComponentDatatype.FLOAT,
            usage: BufferUsage.STATIC_DRAW,
          },
        ],
        1,
      );
      expect(vaf.isDestroyed()).toBe(false);
    });

    it("throws when constructed without a context", function () {
      expect(function () {
        return new VertexArrayFacade(undefined, undefined, undefined);
      }).toThrowDeveloperError();
    });

    it("throws when constructed undefined attributes", function () {
      expect(function () {
        return new VertexArrayFacade(context, undefined, undefined);
      }).toThrowDeveloperError();
    });

    it("throws when constructed without attributes", function () {
      expect(function () {
        return new VertexArrayFacade(context, []);
      }).toThrowDeveloperError();
    });

    it("throws when constructed with attributes without componentsPerAttribute", function () {
      expect(function () {
        return new VertexArrayFacade(context, [{}]);
      }).toThrowDeveloperError();
    });

    it("throws when constructed with attributes with an invalid componentDatatype", function () {
      expect(function () {
        return new VertexArrayFacade(context, [
          {
            componentsPerAttribute: 1,
            componentDatatype: "invalid component datatype",
          },
        ]);
      }).toThrowDeveloperError();
    });

    it("throws when constructed with attributes with an invalid usage", function () {
      expect(function () {
        return new VertexArrayFacade(context, [
          {
            componentsPerAttribute: 1,
            usage: "invalid component usage",
          },
        ]);
      }).toThrowDeveloperError();
    });

    it("throws when constructed with attributes with duplicate indices", function () {
      expect(function () {
        return new VertexArrayFacade(context, [
          {
            index: 0,
            componentsPerAttribute: 1,
          },
          {
            index: 0,
            componentsPerAttribute: 1,
          },
        ]);
      }).toThrowDeveloperError();
    });

    it("subCommit throws when passed an invalid offsetInVertices", function () {
      const positionIndex = 0;
      const vaf = new VertexArrayFacade(
        context,
        [
          {
            index: positionIndex,
            componentsPerAttribute: 3,
            componentDatatype: ComponentDatatype.FLOAT,
            usage: BufferUsage.STATIC_DRAW,
          },
        ],
        10,
      );

      expect(function () {
        vaf.subCommit(-1, 1);
      }).toThrowDeveloperError();

      expect(function () {
        vaf.subCommit(10, 1);
      }).toThrowDeveloperError();

      expect(function () {
        vaf.subCommit(1, 10);
      }).toThrowDeveloperError();
    });
  },
  "WebGL",
);
