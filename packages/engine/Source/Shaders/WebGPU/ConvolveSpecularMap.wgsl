@group(0) @binding(0) var radiance: texture_cube<f32>;
@group(0) @binding(1) var radianceSampler: sampler;
@group(0) @binding(2) var<uniform> faceAndRoughness: vec4f;

fn sampleGGX(xi: vec2f, roughness: f32, normal: vec3f) -> vec3f {
  let squared = roughness * roughness;
  let phi = 6.28318530718 * xi.x;
  let cosine = sqrt((1.0 - xi.y) / (1.0 + (squared - 1.0) * xi.y));
  let sine = sqrt(1.0 - cosine * cosine);
  let up = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), abs(normal.z) < 0.999);
  let tangent = normalize(cross(up, normal));
  let bitangent = cross(normal, tangent);
  return tangent * sine * cos(phi) + bitangent * sine * sin(phi) + normal * cosine;
}

@fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let view = cubeFaceDirection(uv, faceAndRoughness.xyz);
  var color = vec3f(0.0);
  var weight = 0.0;
  let samples = 128u;
  for (var i = 0u; i < samples; i++) {
    let halfVector = sampleGGX(hammersley(i, samples), faceAndRoughness.w, view);
    let light = 2.0 * dot(view, halfVector) * halfVector - view;
    let cosine = max(dot(view, light), 0.0);
    if cosine > 0.0 {
      color += textureSampleLevel(radiance, radianceSampler, light, 0.0).rgb * cosine;
      weight += cosine;
    }
  }
  return vec4f(color / max(weight, 0.00001), 1.0);
}
