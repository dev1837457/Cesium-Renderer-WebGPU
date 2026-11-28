@group(0) @binding(0) var radiance: texture_cube<f32>;
@group(0) @binding(1) var radianceSampler: sampler;

fn shBasis(index: u32, direction: vec3f) -> f32 {
  let x = direction.x;
  let y = direction.y;
  let z = direction.z;
  let coefficients = array<f32, 9>(
    0.2820947918, -0.4886025119 * y, 0.4886025119 * z, -0.4886025119 * x,
    1.0925484306 * y * x, -1.0925484306 * y * z, 0.3153915653 * (3.0 * z * z - 1.0),
    -1.0925484306 * x * z, 0.5462742153 * (x * x - y * y),
  );
  return coefficients[index];
}

@fragment fn main(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let pixel = vec2u(position.xy);
  let index = (2u - pixel.y) * 3u + pixel.x;
  var coefficient = vec3f(0.0);
  let samples = 256u;
  for (var i = 0u; i < samples; i++) {
    let xi = hammersley(i, samples);
    let phi = 6.28318530718 * xi.x;
    let cosine = 1.0 - 2.0 * sqrt(1.0 - xi.y * xi.y);
    let sine = sqrt(max(0.0, 1.0 - cosine * cosine));
    let direction = vec3f(sine * cos(phi), cosine, sine * sin(phi));
    let lookup = vec3f(-direction.xy, direction.z);
    let color = textureSampleLevel(radiance, radianceSampler, lookup, 0.0).rgb;
    coefficient += shBasis(index, direction) * color * sine / f32(samples);
  }
  return vec4f(coefficient, 1.0);
}
