@group(0) @binding(0) var opaqueDepth: texture_depth_2d;
@group(0) @binding(1) var translucentDepth: texture_depth_2d;

@fragment fn main(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let pixel = vec2i(position.xy);
  let opaque = textureLoad(opaqueDepth, pixel, 0);
  let translucent = textureLoad(translucentDepth, pixel, 0);
  let depth = select(0.0, translucent, translucent <= opaque);
  let packed = fract(vec4f(1.0, 255.0, 65025.0, 16581375.0) * depth);
  return packed - packed.yzww * vec4f(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0);
}
