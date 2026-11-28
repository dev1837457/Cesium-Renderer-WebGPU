@group(0) @binding(0) var depthTexture: texture_depth_multisampled_2d;

@fragment fn main(@builtin(position) position: vec4f) -> @builtin(frag_depth) f32 {
  return nearestMultisampleDepth(depthTexture, vec2i(position.xy));
}
