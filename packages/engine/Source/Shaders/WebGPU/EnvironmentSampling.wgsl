fn cubeFaceDirection(uv: vec2f, face: vec3f) -> vec3f {
  let xy = uv * 2.0 - 1.0;
  if face.x != 0.0 {
    return normalize(vec3f(face.x, -xy.y, -xy.x * face.x));
  }
  if face.y != 0.0 {
    return normalize(vec3f(xy.x, face.y, xy.y * face.y));
  }
  return normalize(vec3f(xy.x * face.z, -xy.y, face.z));
}

fn hammersley(index: u32, count: u32) -> vec2f {
  return vec2f(f32(index) / f32(count), f32(reverseBits(index)) * 2.3283064365386963e-10);
}
