// Pack [count, stride, vertexIndex, ...vertexWords, vertexIndex, ...].
// Each destination occurs exactly once. Copying words preserves packed colors,
// encoded positions, and arbitrary vertex formats without float conversion.
const scatterSource = `
@group(0) @binding(0) var<storage, read> edits: array<u32>;
@group(0) @binding(1) var<storage, read_write> vertices: array<u32>;

@compute @workgroup_size(64)
fn scatter(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= edits[0]) { return; }
  let stride = edits[1];
  let base = 2u + id.x * (stride + 1u);
  let offset = edits[base] * stride;
  for (var i = 0u; i < stride; i++) {
    vertices[offset + i] = edits[base + 1u + i];
  }
}`;

const pipelines = new WeakMap();

/**
 * Share one scratch buffer per context. Submitting immediately keeps updates
 * in queue order with writeBuffer, even outside a frame or between two draws.
 * @private
 */
function scatterVertices(context, buffer, count) {
  const { device } = context;
  const stride = buffer.vertexSizeInBytes / 4;
  const words = 2 + count * (stride + 1);
  const target = buffer.vertexBuffer._getBuffer();
  const groups = Math.ceil(count / 64);
  if (
    !(target.usage & GPUBufferUsage.STORAGE) ||
    groups > device.limits.maxComputeWorkgroupsPerDimension ||
    words * 4 >
      Math.min(
        device.limits.maxStorageBufferBindingSize,
        device.limits.maxBufferSize,
      )
  ) {
    return false;
  }
  let pipeline = pipelines.get(device);
  if (!pipeline) {
    pipeline = device.createComputePipeline({
      layout: "auto",
      compute: {
        module: device.createShaderModule({ code: scatterSource }),
        entryPoint: "scatter",
      },
    });
    pipelines.set(device, pipeline);
  }
  let scratch = context.cache.vertexEdits;
  if (!scratch || scratch.data.length < words) {
    scratch?.destroy();
    const size = Math.min(
      4 * 2 ** Math.ceil(Math.log2(words)),
      device.limits.maxStorageBufferBindingSize,
      device.limits.maxBufferSize,
    );
    const edits = device.createBuffer({
      size,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    scratch = context.cache.vertexEdits = {
      data: new Uint32Array(size / 4),
      edits,
      bindings: new WeakMap(),
      destroy() {
        edits.destroy();
      },
    };
  }
  const { data, edits, bindings } = scratch;
  data[0] = count;
  data[1] = stride;
  const source = new Uint32Array(buffer.arrayBuffer);
  let cursor = 2;
  for (const { start, end } of buffer.pendingRanges) {
    for (let word = start / 4; word < end / 4; word += stride) {
      data[cursor++] = word / stride;
      for (let i = 0; i < stride; ++i) {
        data[cursor++] = source[word + i];
      }
    }
  }
  let binding = bindings.get(target);
  if (!binding) {
    binding = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: edits } },
        { binding: 1, resource: { buffer: target } },
      ],
    });
    bindings.set(target, binding);
  }
  device.queue.writeBuffer(edits, 0, data, 0, words);
  const encoder = device.createCommandEncoder();
  const pass = encoder.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, binding);
  pass.dispatchWorkgroups(groups);
  pass.end();
  device.queue.submit([encoder.finish()]);
  return true;
}
export default scatterVertices;
