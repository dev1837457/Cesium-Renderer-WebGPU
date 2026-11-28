struct Uniforms {
  model: mat4x4f,
  modelViewProjection: mat4x4f,
  cameraAndEyeHeight: vec4f,
  ellipsoidAndLightingMode: vec4f,
  sceneLight: vec4f,
  sunLight: vec4f,
  rayleigh: vec4f,
  mie: vec4f,
  scattering: vec4f,
  hueSaturationBrightness: vec4f,
}

struct Scattering {
  rayleigh: vec3f,
  mie: vec3f,
  alpha: f32,
  underGlobe: f32,
}

struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) world: vec3f,
  @location(1) rayleigh: vec3f,
  @location(2) mie: vec3f,
  @location(3) opacity: vec2f,
}

@group(0) @binding(0) var<uniform> uniforms: Uniforms;
fn scatteringAt(position: vec3f, light: vec3f) -> Scattering {
  let camera = uniforms.cameraAndEyeHeight.xyz;
  let eyeHeight = uniforms.cameraAndEyeHeight.w;
  let ellipsoid = uniforms.ellipsoidAndLightingMode;
  let radialDifference = ellipsoid.x - ellipsoid.z;
  let adjustment = radialDifference * (0.25 + 0.5 * clamp((eyeHeight - ellipsoid.x * 0.25) / (ellipsoid.x * 0.75), 0.0, 1.0));
  let innerRadius = length(camera) - eyeHeight - adjustment;
  let cameraRay = position - camera;
  let primaryLength = length(cameraRay);
  let primaryDirection = normalize(cameraRay);

  if (uniforms.scattering.w != 0.0) {
    let earth = sphereIntersection(camera, primaryDirection, innerRadius + adjustment);
    if (earth.x > 0.0) {
      let direction = normalize(position);
      let ground = direction / length(direction / ellipsoid.xyz);
      let angle = dot(normalize(camera), direction);
      let opacity = 1.0 - clamp(length(camera - ground) / ellipsoid.x, 0.0, 1.0);
      return Scattering(vec3f(0.1, 0.2, 0.3) * exp(-angle) * opacity, vec3f(0.0), opacity, 1.0);
    }
  }

  let scattering = integrateAtmosphere(camera, primaryDirection, primaryLength, light, innerRadius, uniforms.rayleigh, uniforms.mie);
  let day = select(1.0, clamp(dot(normalize(position), light), 0.0, 1.0), ellipsoid.w != 0.0);
  let alpha = clamp((atmosphereThickness - eyeHeight) / atmosphereThickness, 0.0, 1.0);
  return Scattering(
    scattering.rayleigh,
    scattering.mie,
    alpha * sqrt(day),
    0.0,
  );
}

fn lightAt(position: vec3f) -> vec3f {
  let mode = uniforms.ellipsoidAndLightingMode.w;
  if (mode == 2.0) {
    return normalize(uniforms.sunLight.xyz);
  }
  if (mode == 1.0) {
    return normalize(uniforms.sceneLight.xyz);
  }
  return normalize(position);
}

@vertex fn vertex(@location(0) position: vec3f) -> VertexOutput {
  let world = (uniforms.model * vec4f(position, 1.0)).xyz;
  var clip = uniforms.modelViewProjection * vec4f(position, 1.0);
  clip.z = (clip.z + clip.w) * 0.5;
  var scattering = Scattering(vec3f(0.0), vec3f(0.0), 0.0, 0.0);
  if (uniforms.scattering.z == 0.0) {
    scattering = scatteringAt(world, lightAt(world));
  }
  return VertexOutput(clip, world, scattering.rayleigh, scattering.mie, vec2f(scattering.alpha, scattering.underGlobe));
}

@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {
  let light = lightAt(input.world);
  var scattering = Scattering(input.rayleigh, input.mie, input.opacity.x, input.opacity.y);
  if (uniforms.scattering.z != 0.0) {
    scattering = scatteringAt(input.world, light);
  }

  let cosine = dot(normalize(input.world - uniforms.cameraAndEyeHeight.xyz), light);
  let effects = AtmosphereScattering(scattering.rayleigh, scattering.mie, 0.0);
  let linear = atmosphereColor(effects, cosine, uniforms.scattering.y, uniforms.scattering.x);
  var color = pow(toneMap(linear), vec3f(1.0 / 2.2));
  color = shiftColor(color, uniforms.hueSaturationBrightness.xyz);
  var alpha = scattering.alpha;
  if (scattering.underGlobe == 0.0) {
    alpha = mix(color.b, 1.0, alpha) * smoothstep(0.0, 1.0, uniforms.hueSaturationBrightness.w);
  }
  return vec4f(color, alpha);
}
