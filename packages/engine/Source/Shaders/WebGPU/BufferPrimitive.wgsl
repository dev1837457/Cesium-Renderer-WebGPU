struct Uniforms {
  projection: mat4x4f,
  modelView: mat4x4f,
  cameraHigh: vec4f,
  cameraLow: vec4f,
  viewport: vec4f,
  depth: vec4f,
  styleColor: vec4f,
  styleOutline: vec4f,
  styleOptions: vec4f,
}

@group(0) @binding(0) var<uniform> uniforms: Uniforms;

fn unpackRgb(value: f32) -> vec3f {
  let bits = u32(value);
  return vec3f(f32(bits >> 16u), f32((bits >> 8u) & 255u), f32(bits & 255u)) / 255.0;
}

fn bufferPrimitiveDepth(position: vec4f, depth: f32) -> f32 {
  if uniforms.depth.w == 0.0 {
    return position.z;
  }
  if depth <= 0.9999999 || depth > uniforms.depth.y {
    discard;
  }
  return log2(depth) * uniforms.depth.z;
}
