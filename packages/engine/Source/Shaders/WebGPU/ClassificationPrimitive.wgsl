fn decodeExtrusion(encoded: vec2f) -> vec3f {
  if all(encoded == vec2f(0.0)) {
    return vec3f(0.0);
  }
  let xy = encoded / 65535.0 * 2.0 - 1.0;
  let z = 1.0 - abs(xy.x) - abs(xy.y);
  let signXY = select(vec2f(-1.0), vec2f(1.0), xy >= vec2f(0.0));
  let folded = (1.0 - abs(xy.yx)) * signXY;
  return normalize(vec3f(select(xy, folded, z < 0.0), z));
}

fn classificationDepth(input: VertexOutput) -> f32 {
  if uniforms.depth.w == 0.0 {
    return clamp(input.windowDepth * input.position.w, 0.0, 1.0);
  }
  return clamp(log2(max(input.logDepth, 1.0)) * uniforms.depth.z, 0.0, 1.0);
}

@fragment fn classifyStencil(input: VertexOutput) -> FragmentOutput {
  let color = select(vec4f(0.0), input.color, uniforms.scene.y != 0.0);
  return FragmentOutput(color, classificationDepth(input));
}

@fragment fn classifyColor(input: VertexOutput) -> FragmentOutput {
  let sampled = sampleMaterial(input);
  let color = vec4f(sampled.rgb * sampled.a, sampled.a);
  return FragmentOutput(color, classificationDepth(input));
}

@fragment fn classifyPick(input: VertexOutput) -> FragmentOutput {
  return FragmentOutput(input.pickColor, classificationDepth(input));
}
