import { DeveloperError } from "@cesium/core";

const shader = `
struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) slice: u32,
}

@vertex fn vertex(@builtin(vertex_index) index: u32, @builtin(instance_index) slice: u32) -> VertexOutput {
  let uv = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
  return VertexOutput(vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0), uv, slice);
}

@group(0) @binding(0) var volume: texture_3d<f32>;
@group(0) @binding(1) var volumeSampler: sampler;

@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {
  let depth = max(1u, textureDimensions(volume).z / 2u);
  let z = (f32(input.slice) + 0.5) / f32(depth);
  return textureSampleLevel(volume, volumeSampler, vec3f(input.uv, z), 0.0);
}
`;

const resources = new WeakMap();

export function validateVolumeMipmaps(device, format) {
  if (!format.endsWith("unorm") && !format.endsWith("float")) {
    throw new DeveloperError("The 3D texture format cannot generate mipmaps.");
  }
  if (
    format.endsWith("32float") &&
    !device.features.has("float32-filterable")
  ) {
    throw new DeveloperError(
      "Filtering this texture format requires float32-filterable.",
    );
  }
}

/**
 * Renders every slice of each subsequent mip level from the previous volume.
 * @private
 */
export default function generateVolumeMipmaps(device, encoder, texture) {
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

  const viewAt = (baseMipLevel) =>
    texture.gpuTexture.createView({ baseMipLevel, mipLevelCount: 1 });
  let source = viewAt(0);
  for (let level = 1; level < texture.mipLevelCount; level++) {
    const destination = viewAt(level);
    const bindGroup = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: source },
        { binding: 1, resource: cache.sampler },
      ],
    });
    const depth = Math.max(1, texture.depth >> level);
    for (let slice = 0; slice < depth; slice++) {
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: destination,
            depthSlice: slice,
            loadOp: "clear",
            storeOp: "store",
          },
        ],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.draw(3, 1, 0, slice);
      pass.end();
    }
    source = destination;
  }
}
