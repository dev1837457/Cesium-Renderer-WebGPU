fn unpackWindowDepth(packed: vec4f) -> f32 {
  return dot(packed, vec4f(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0));
}

fn windowToEye(
  position: vec2f,
  depth: f32,
  inverseProjection: mat4x4f,
  viewport: vec4f,
  frustum: vec4f,
) -> vec3f {
  let window = (position - viewport.xy) / viewport.zw;
  let ndc = window * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0);
  var z = depth * 2.0 - 1.0;
  if frustum.w != 0.0 {
    let near = frustum.x;
    let far = frustum.y;
    let distance = exp2(depth * frustum.z) + near - 1.0;
    z = ((far + near) - (2.0 * far * near) / max(distance, near)) / (far - near);
  }
  let eye = inverseProjection * vec4f(ndc, z, 1.0);
  return eye.xyz / eye.w;
}
