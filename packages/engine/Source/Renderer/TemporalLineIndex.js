import { Cartesian4, ComponentDatatype, IndexDatatype, PrimitiveType } from "@cesium/core";
import shader from "../Shaders/WebGPU/TemporalLineIndex.js";
import Buffer from "./Buffer.js";

const pipelines = new WeakMap();
const groups = new WeakMap();

function pipelineFor(device) {
  let pipeline = pipelines.get(device);
  if (!pipeline) {
    const module = device.createShaderModule({ code: shader });
    pipeline = device.createComputePipeline({
      layout: "auto",
      compute: { module, entryPoint: "compact" },
    });
    pipelines.set(device, pipeline);
  }
  return pipeline;
}

// All pages that share a clock use one uniform write and one compute pass.
// Instance and vertex data stay untouched, including for derived pick passes.
function groupFor(context, interval) {
  let clocks = groups.get(context);
  if (!clocks) {
    clocks = new WeakMap();
    groups.set(context, clocks);
  }
  let group = clocks.get(interval);
  if (!group) {
    const device = context.device;
    group = {
      clocks,
      interval,
      pipeline: pipelineFor(device),
      pages: new Set(),
      pending: new Set(),
      abortedFrames: context._abortedFrames,
      previous: new Cartesian4(NaN, NaN, NaN, NaN),
      values: new Float32Array(4),
      uniform: device.createBuffer({
        size: 16,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      }),
    };
    clocks.set(interval, group);
  }
  return group;
}

/**
 * Optional acceleration for static, independent line pairs with split time
 * coordinates in st. The appearance still defines exact fragment clipping.
 * @private
 */
class TemporalLineIndex {
  static supports(geometry) {
    const st = geometry.attributes.st;
    return (
      geometry.primitiveType === PrimitiveType.LINES &&
      geometry.indices === undefined &&
      st?.componentDatatype === ComponentDatatype.FLOAT &&
      st.componentsPerAttribute === 2 &&
      st.values.length % 4 === 0 &&
      st.values.length >= 1024 &&
      st.values.length <= 65536
    );
  }

  static create(context, va, location, interval) {
    let input;
    for (let i = 0; i < va.numberOfAttributes; i++) {
      const attr = va.getAttribute(i);
      if (attr.index === location) {
        input = attr.vertexBuffer._getBuffer();
        break;
      }
    }
    // The VA may have packed other attributes into this buffer.
    if (!input || !(input.usage & GPUBufferUsage.STORAGE)) {
      return;
    }
    return new TemporalLineIndex(context, va, input, interval);
  }

  constructor(context, va, input, interval) {
    const group = groupFor(context, interval);
    this.group = group;
    this.indirect = context.device.createBuffer({
      size: 20,
      usage: GPUBufferUsage.INDIRECT | GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    // The index buffer is owned and destroyed by the vertex array.
    va.indexBuffer = Buffer.createIndexBuffer({
      context,
      sizeInBytes: input.size / 4,
      indexDatatype: IndexDatatype.UNSIGNED_SHORT,
    });
    this.binding = context.device.createBindGroup({
      layout: group.pipeline.getBindGroupLayout(0),
      entries: [group.uniform, input, va.indexBuffer._getBuffer(), this.indirect].map(
        (buffer, binding) => ({ binding, resource: { buffer } }),
      ),
    });
    group.pages.add(this);
    group.pending.add(this);
  }

  update(context) {
    const g = this.group;
    // The last encoded compaction may never have reached the queue.
    const changed =
      g.abortedFrames !== context._abortedFrames ||
      !Cartesian4.equals(g.interval, g.previous);
    if (!changed && !g.pending.size) {
      return;
    }
    if (changed) {
      Cartesian4.clone(g.interval, g.previous);
      Cartesian4.pack(g.interval, g.values);
      context.device.queue.writeBuffer(g.uniform, 0, g.values);
    }
    context._endPass();
    const pass = context._encoder.beginComputePass();
    pass.setPipeline(g.pipeline);
    for (const page of changed ? g.pages : g.pending) {
      pass.setBindGroup(0, page.binding);
      pass.dispatchWorkgroups(1);
    }
    pass.end();
    g.abortedFrames = context._abortedFrames;
    g.pending.clear();
  }

  destroy() {
    const g = this.group;
    this.indirect.destroy();
    g.pages.delete(this);
    g.pending.delete(this);
    if (!g.pages.size) {
      g.uniform.destroy();
      g.clocks.delete(g.interval);
    }
  }
}

export default TemporalLineIndex;
