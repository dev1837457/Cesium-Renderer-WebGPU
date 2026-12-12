import shader from "../Shaders/WebGPU/GaussianDepthSort.js";

const programs = new WeakMap();
function getProgram(device) {
  let program = programs.get(device);
  if (program) {
    return program;
  }
  const module = device.createShaderModule({ code: shader });
  const bindings = device.createBindGroupLayout({
    entries: Array.from({ length: 8 }, (_, binding) => ({
      binding,
      visibility: GPUShaderStage.COMPUTE,
      buffer: {
        type:
          binding < 2
            ? "uniform"
            : binding === 2
              ? "read-only-storage"
              : "storage",
      },
    })),
  });
  const layout = device.createPipelineLayout({ bindGroupLayouts: [bindings] });
  const stages = ["keys", "histogram", "prefix", "reorder"].map((entryPoint) =>
    device.createComputePipeline({ layout, compute: { module, entryPoint } }),
  );
  program = { bindings, stages };
  programs.set(device, program);
  return program;
}

/**
 * Sort an immutable, committed snapshot into its existing instance buffer.
 * The worker still owns snapshot creation and all unsupported cases.
 * @private
 */
class GaussianDepthSort {
  static supports(context, count) {
    const { limits } = context.device;
    // Bound the serial work in each bucket scan and the scratch footprint.
    return (
      count > 0 &&
      count <= 1048576 &&
      limits.maxStorageBuffersPerShaderStage >= 6 &&
      count * 12 <=
        Math.min(limits.maxStorageBufferBindingSize, limits.maxBufferSize) &&
      Math.ceil(count / 128) <= limits.maxComputeWorkgroupsPerDimension
    );
  }

  constructor(context, positions, count, target) {
    const { device } = context;
    const { bindings, stages } = getProgram(device);
    this.stages = stages;
    this.groups = Math.ceil(count / 128);
    this.buffers = [];
    const allocate = (size, usage = GPUBufferUsage.STORAGE) => {
      const buffer = device.createBuffer({ size, usage });
      this.buffers.push(buffer);
      return buffer;
    };
    this.row = new Float32Array(4);
    this.camera = allocate(
      16,
      GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    );
    const alignment = device.limits.minUniformBufferOffsetAlignment;
    const shifts = allocate(
      alignment * 8,
      GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    );
    const offsets = new Uint32Array(alignment * 2);
    for (let i = 0; i < 8; i++) {
      offsets[(i * alignment) / 4] = i * 4;
    }
    device.queue.writeBuffer(shifts, 0, offsets);
    const xyz = allocate(
      count * 12,
      GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    );
    device.queue.writeBuffer(xyz, 0, positions, 0, count * 3);
    const a = allocate(count * 8);
    const b = allocate(count * 8);
    const ranks = allocate(count * 4);
    const buckets = allocate(this.groups * 64);
    this.bindings = Array.from({ length: 8 }, (_, i) =>
      device.createBindGroup({
        layout: bindings,
        entries: [
          this.camera,
          shifts,
          xyz,
          i % 2 === 0 ? a : b,
          i % 2 === 0 ? b : a,
          ranks,
          buckets,
          target,
        ].map((buffer, binding) => ({
          binding,
          resource:
            binding === 1
              ? { buffer, offset: i * alignment, size: 4 }
              : { buffer },
        })),
      }),
    );
  }

  sort(context, modelView) {
    const row = this.row;
    for (let i = 0; i < 4; i++) {
      row[i] = modelView[i * 4 + 2];
    }
    context.device.queue.writeBuffer(this.camera, 0, row);
    context._endPass();
    const pass = context._encoder.beginComputePass();
    const [keys, histogram, prefix, reorder] = this.stages;
    pass.setPipeline(keys);
    pass.setBindGroup(0, this.bindings[0]);
    pass.dispatchWorkgroups(this.groups);
    for (const group of this.bindings) {
      pass.setBindGroup(0, group);
      pass.setPipeline(histogram);
      pass.dispatchWorkgroups(this.groups);
      pass.setPipeline(prefix);
      pass.dispatchWorkgroups(1);
      pass.setPipeline(reorder);
      pass.dispatchWorkgroups(this.groups);
    }
    pass.end();
  }

  destroy() {
    for (const buffer of this.buffers) {
      buffer.destroy();
    }
  }
}
export default GaussianDepthSort;
