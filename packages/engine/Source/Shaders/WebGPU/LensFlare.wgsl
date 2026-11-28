struct LensFlareUniforms {
  sunAndRotation: vec4f,
  globe: vec4f,
  viewport: vec4f,
  lens: vec4f,
  dirt: vec4f,
}

@group(0) @binding(0) var colorTexture: texture_2d<f32>;
@group(0) @binding(1) var colorSampler: sampler;
@group(0) @binding(2) var dirtTexture: texture_2d<f32>;
@group(0) @binding(3) var dirtSampler: sampler;
@group(0) @binding(4) var starTexture: texture_2d<f32>;
@group(0) @binding(5) var starSampler: sampler;
@group(0) @binding(6) var<uniform> uniforms: LensFlareUniforms;

fn globeFade(uv: vec2f) -> f32 {
  let ndc = uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0);
  let offset = (ndc - uniforms.globe.xy) * uniforms.viewport.xy;
  let pixels = max(1.0, uniforms.globe.z * uniforms.viewport.x);
  return clamp(length(offset) / pixels - 0.8, 0.0, 1.0);
}

fn distortedColor(uv: vec2f, direction: vec2f, stretch: f32) -> vec3f {
  let redUv = uv - direction * stretch;
  let blueUv = uv + direction * stretch;
  let red = textureSampleLevel(colorTexture, colorSampler, redUv, 0.0).r * globeFade(redUv);
  let green = textureSampleLevel(colorTexture, colorSampler, uv, 0.0).g * globeFade(uv);
  let blue = textureSampleLevel(colorTexture, colorSampler, blueUv, 0.0).b * globeFade(blueUv);
  return clamp(vec3f(red, green, blue), vec3f(0.0), vec3f(1.0));
}

fn mirrorRepeat(uv: vec2f) -> vec2f {
  return 1.0 - abs(fract(uv * 0.5) * 2.0 - 1.0);
}

@fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let original = textureSampleLevel(colorTexture, colorSampler, uv, 0.0);
  if (uniforms.sunAndRotation.w == 0.0) {
    return original;
  }

  let flipped = 1.0 - uv;
  let ghost = (vec2f(0.5) - flipped) * uniforms.lens.y;
  let direction = ghost / max(length(ghost), 0.000001);
  let stretch = uniforms.viewport.z * uniforms.lens.x / uniforms.viewport.x;
  var result = vec3f(0.0);
  for (var i = 0; i < 4; i++) {
    result += distortedColor(fract(flipped + ghost * f32(i)), direction, stretch);
  }

  let haloUv = flipped + direction * uniforms.lens.z;
  let haloWeight = pow(max(1.0 - length(vec2f(0.5) - fract(haloUv)) / length(vec2f(0.5)), 0.0), 5.0);
  result += distortedColor(haloUv, direction, stretch) * haloWeight * 1.5;

  let dirtUv = uv * uniforms.viewport.xy / (uniforms.viewport.z * vec2f(textureDimensions(dirtTexture)));
  result += uniforms.dirt.x * textureSampleLevel(dirtTexture, dirtSampler, mirrorRepeat(dirtUv), 0.0).rgb;

  let centered = uv * 2.0 - 1.0;
  let rotation = uniforms.sunAndRotation.z;
  let c = cos(rotation);
  let s = sin(rotation);
  let starUv = (mat2x2f(vec2f(c, s), vec2f(-s, c)) * centered) * 0.5 + 0.5;
  let star = textureSampleLevel(starTexture, starSampler, starUv, 0.0).rgb;
  let sunDistance = length(uniforms.sunAndRotation.xy);
  let weight = max(1.0 - sunDistance, 0.0) * sunDistance * max(1.0 - length(centered), 0.0) * 2.0;
  return vec4f(original.rgb + result * star * (uniforms.lens.w * weight), original.a);
}
