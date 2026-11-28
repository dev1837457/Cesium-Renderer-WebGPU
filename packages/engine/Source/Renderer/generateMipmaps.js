import { DeveloperError } from "@cesium/core";

const shader = `
struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
}

@vertex fn vertex(@builtin(vertex_index) index: u32) -> VertexOutput {
  let uv = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
  return VertexOutput(vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0), uv);
}

@group(0) @binding(0) var sourceSampler: sampler;
@group(0) @binding(1) var sourceTexture: texture_2d<f32>;

@fragment fn fragment(in: VertexOutput) -> @location(0) vec4f {
  return textureSample(sourceTexture, sourceSampler, in.uv);
}
`;

const resources = new WeakMap();

/**
 * Encodes 2D mipmap generation, one pass per level and array layer.
 * @private
 */
function generateMipmaps(device, encoder, texture) {
  if (texture.mipLevelCount <= 1) {
    return;
  }
  if (
    texture.format.endsWith("32float") &&
    !device.features.has("float32-filterable")
  ) {
    throw new DeveloperError(
      "Filtering this texture format requires float32-filterable.",
    );
  }
  let cache = resources.get(device);
  if (cache === undefined) {
    cache = {
      module: device.createShaderModule({ code: shader }),
      sampler: device.createSampler({
        minFilter: "linear",
        magFilter: "linear",
      }),
      pipelines: new Map(),
    };
    resources.set(device, cache);
  }

  let pipeline = cache.pipelines.get(texture.format);
  if (pipeline === undefined) {
    pipeline = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: cache.module, entryPoint: "vertex" },
      fragment: {
        module: cache.module,
        entryPoint: "fragment",
        targets: [{ format: texture.format }],
      },
    });
    cache.pipelines.set(texture.format, pipeline);
  }

  for (let layer = 0; layer < texture.layers; layer++) {
    const viewAt = (level) =>
      texture.gpuTexture.createView({
        dimension: "2d",
        baseMipLevel: level,
        mipLevelCount: 1,
        baseArrayLayer: layer,
        arrayLayerCount: 1,
      });
    let source = viewAt(0);
    for (let level = 1; level < texture.mipLevelCount; level++) {
      const destination = viewAt(level);
      const bindGroup = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: cache.sampler },
          { binding: 1, resource: source },
        ],
      });
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          { view: destination, loadOp: "clear", storeOp: "store" },
        ],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.draw(3);
      pass.end();
      source = destination;
    }
  }
}

export default generateMipmaps;
