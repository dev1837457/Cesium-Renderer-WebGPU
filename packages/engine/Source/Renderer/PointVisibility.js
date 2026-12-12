import { Cartesian3, EncodedCartesian3, Matrix4 } from "@cesium/core";
import shader from "../Shaders/WebGPU/PointVisibility.js";
import Buffer from "./Buffer.js";
import VertexArray from "./VertexArray.js";

const pipelines = new WeakMap();

function getPipelines(device) {
  let result = pipelines.get(device);
  if (!result) {
    const module = device.createShaderModule({ code: shader });
    const bindings = device.createBindGroupLayout({
      entries: [
        "uniform",
        "read-only-storage",
        "storage",
        "storage",
        "storage",
      ].map((type, binding) => ({
        binding,
        visibility: GPUShaderStage.COMPUTE,
        buffer: { type },
      })),
    });
    const layout = device.createPipelineLayout({
      bindGroupLayouts: [bindings],
    });
    const stages = ["classify", "prefix", "compact"].map((entryPoint) =>
      device.createComputePipeline({ layout, compute: { module, entryPoint } }),
    );
    result = { bindings, stages };
    pipelines.set(device, result);
  }
  return result;
}

const values = new Float32Array(44);
const view = new Matrix4();
const eye = new EncodedCartesian3();

/**
 * Compact a single point instance stream before the render passes. The GPU
 * writes both the ordered instances and the count for drawIndirect.
 * @private
 */
class PointVisibility {
  static supports(va, count, context) {
    if (
      count < 1024 ||
      va.layouts.length !== 1 ||
      Math.ceil(count / 128) >
        context.device.limits.maxComputeWorkgroupsPerDimension
    ) {
      return false;
    }
    // Location and offsets must match the compute shader's high/low/size prefix.
    const layout = va.layouts[0];
    const source = va.getAttribute(0).vertexBuffer?._getBuffer();
    return (
      source !== undefined &&
      !!(source.usage & GPUBufferUsage.STORAGE) &&
      source.size === count * layout.arrayStride &&
      layout.attributes.some((a) => a.shaderLocation === 0 && a.offset === 0) &&
      layout.attributes.some(
        (a) => a.shaderLocation === 1 && a.offset === 12,
      ) &&
      layout.attributes.some((a) => a.shaderLocation === 6 && a.offset === 24)
    );
  }

  constructor(context, va, count) {
    const { device } = context;
    const source = va.getAttribute(0).vertexBuffer._getBuffer();
    this.input = va;
    this.groups = Math.ceil(count / 128);
    this.stride = va.layouts[0].arrayStride / 4;
    const vertexBuffer = Buffer.createVertexBuffer({
      context,
      sizeInBytes: source.size,
      storage: true,
    });
    this.output = new VertexArray({
      context,
      attributes: Array.from({ length: va.numberOfAttributes }, (_, i) => ({
        ...va.getAttribute(i),
        vertexBuffer,
      })),
    });
    this.blocks = device.createBuffer({
      size: this.groups * 32,
      usage: GPUBufferUsage.STORAGE,
    });
    this.indirectBuffer = device.createBuffer({
      size: 16,
      usage:
        GPUBufferUsage.INDIRECT |
        GPUBufferUsage.STORAGE |
        GPUBufferUsage.COPY_SRC,
    });
    this.camera = device.createBuffer({
      size: values.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const { bindings, stages } = getPipelines(device);
    this.stages = stages;
    this.binding = device.createBindGroup({
      layout: bindings,
      entries: [
        this.camera,
        source,
        this.blocks,
        vertexBuffer._getBuffer(),
        this.indirectBuffer,
      ].map((buffer, binding) => ({ binding, resource: { buffer } })),
    });
  }

  update(frameState) {
    const { camera, context } = frameState;
    Matrix4.pack(camera.frustum.projectionMatrix, values);
    Matrix4.setTranslation(camera.viewMatrix, Cartesian3.ZERO, view);
    Matrix4.pack(view, values, 16);
    EncodedCartesian3.fromCartesian(camera.positionWC, eye);
    Cartesian3.pack(eye.high, values, 32);
    Cartesian3.pack(eye.low, values, 36);
    values[40] = context.drawingBufferWidth;
    values[41] = context.drawingBufferHeight;
    values[42] = context.uniformState.pixelRatio;
    values[43] = this.stride;
    context.device.queue.writeBuffer(this.camera, 0, values);
    context._endPass();
    const pass = context._encoder.beginComputePass();
    pass.setBindGroup(0, this.binding);
    for (let i = 0; i < this.stages.length; i++) {
      pass.setPipeline(this.stages[i]);
      pass.dispatchWorkgroups(i === 1 ? 1 : this.groups);
    }
    pass.end();
  }

  destroy() {
    this.output.destroy();
    this.blocks.destroy();
    this.indirectBuffer.destroy();
    this.camera.destroy();
  }
}
export default PointVisibility;
