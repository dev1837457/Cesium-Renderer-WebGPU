import { DeveloperError, IndexDatatype, PrimitiveType } from "@cesium/core";
import Buffer from "./Buffer.js";
import BufferUsage from "./BufferUsage.js";
import expandIndicesShader from "../Shaders/WebGPU/ExpandPrimitiveIndices.js";

const pipelines = new WeakMap();
const workgroupSize = 64;

function makeSequentialIndices(count, offset, triangleFan) {
  if (triangleFan) {
    const array = new Uint32Array((count - 2) * 3);
    for (let index = 0; index < count - 2; index++) {
      const start = index * 3;
      array[start] = offset;
      array[start + 1] = offset + index + 1;
      array[start + 2] = offset + index + 2;
    }
    return array;
  }

  const array = new Uint32Array(count + 1);
  for (let index = 0; index < count; index++) {
    array[index] = offset + index;
  }
  array[count] = offset;
  return array;
}

function expandGpuIndices(
  context,
  source,
  destination,
  offset,
  count,
  triangleFan,
) {
  const { device } = context;
  let pipeline = pipelines.get(device);
  if (pipeline === undefined) {
    const module = device.createShaderModule({ code: expandIndicesShader });
    pipeline = device.createComputePipeline({
      layout: "auto",
      compute: { module, entryPoint: "main" },
    });
    pipelines.set(device, pipeline);
  }

  const invocations = triangleFan ? count - 2 : count + 1;
  const groups = Math.ceil(invocations / workgroupSize);
  const columns = Math.min(
    groups,
    device.limits.maxComputeWorkgroupsPerDimension,
  );
  const rows = Math.ceil(groups / columns);
  const uniform = Buffer.createUniformBuffer({
    context,
    typedArray: new Uint32Array([
      offset,
      count,
      4 / source.bytesPerIndex,
      Number(triangleFan),
      columns * workgroupSize,
      0,
      0,
      0,
    ]),
  });
  context.destroyAfterFrame(uniform);
  const bindings = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: uniform._getBuffer() } },
      { binding: 1, resource: { buffer: source._getBuffer() } },
      { binding: 2, resource: { buffer: destination._getBuffer() } },
    ],
  });

  context._endPass();
  const pass = context._encoder.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, bindings);
  pass.dispatchWorkgroups(columns, rows);
  pass.end();
}

/** Converts the two Cesium primitive types that have no native WebGPU topology. @private */
function expandPrimitiveIndices(command, context) {
  const triangleFan = command.primitiveType === PrimitiveType.TRIANGLE_FAN;
  const vertexArray = command.vertexArray;
  const source = vertexArray?.indexBuffer;
  const available = source?.numberOfIndices ?? vertexArray?.numberOfVertices;
  const offset = command.offset ?? 0;
  const count = command.count ?? available - offset;
  if (
    !Number.isSafeInteger(count) ||
    count < 0 ||
    (available !== undefined && offset + count > available)
  ) {
    throw new DeveloperError(
      "Primitive element range exceeds the input buffer.",
    );
  }
  if (count < (triangleFan ? 3 : 2)) {
    return undefined;
  }

  const options = {
    context,
    usage: BufferUsage.STATIC_DRAW,
    indexDatatype: IndexDatatype.UNSIGNED_INT,
  };
  const indexCount = triangleFan ? (count - 2) * 3 : count + 1;
  const indexBuffer = Buffer.createIndexBuffer(
    source === undefined
      ? {
          ...options,
          typedArray: makeSequentialIndices(count, offset, triangleFan),
        }
      : { ...options, sizeInBytes: indexCount * Uint32Array.BYTES_PER_ELEMENT },
  );
  context.destroyAfterFrame(indexBuffer);
  if (source !== undefined) {
    expandGpuIndices(context, source, indexBuffer, offset, count, triangleFan);
  }
  return {
    indexBuffer,
    indexCount,
    topology: triangleFan ? "triangle-list" : "line-strip",
  };
}

export default expandPrimitiveIndices;
