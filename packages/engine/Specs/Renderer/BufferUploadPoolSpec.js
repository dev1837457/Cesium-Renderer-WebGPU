import BufferUploadPool from "../../Source/Renderer/BufferUploadPool.js";

describe("Renderer/BufferUploadPool", function () {
  it("preserves float upload bits and pads byte uploads", function () {
    const buffer = { destroy() {} };
    const device = {
      createBuffer: () => buffer,
      queue: { writeBuffer: jasmine.createSpy("writeBuffer") },
    };
    const pool = new BufferUploadPool(device, GPUBufferUsage.UNIFORM, 4);
    try {
      const bits = new Uint32Array([0xffffffff, 0x80000000, 0x3f800000]);
      pool.allocate(new Float32Array(bits.buffer, 4, 2));
      pool.allocate(new Float32Array(bits.buffer, 0, 1));
      pool.allocate(new Uint8Array([1, 2]));
      pool.upload();
      const [uploadedBuffer, offset, bytes, sourceOffset, byteLength] =
        device.queue.writeBuffer.calls.mostRecent().args;
      expect(uploadedBuffer).toBe(buffer);
      expect(offset).toBe(0);
      expect(sourceOffset).toBe(0);
      expect(byteLength).toBe(16);
      expect(Array.from(new Uint32Array(bytes.buffer, 0, 3))).toEqual([
        0x80000000, 0x3f800000, 0xffffffff,
      ]);
      expect(Array.from(bytes.slice(12, 16))).toEqual([1, 2, 0, 0]);
    } finally {
      pool.destroy();
    }
  });
});
