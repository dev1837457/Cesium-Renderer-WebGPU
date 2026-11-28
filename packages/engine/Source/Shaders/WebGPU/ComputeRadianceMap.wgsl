struct RadianceUniforms {
  enuToWorld: mat4x4f,
  temeToWorld: mat4x4f,
  faceAndHeight: vec4f,
  position: vec4f,
  radiiAndLighting: vec4f,
  adjustments: vec4f,
  ground: vec4f,
  background: vec4f,
  rayleigh: vec4f,
  mie: vec4f,
  sky: vec4f,
  shift: vec4f,
  sunDirection: vec4f,
  lightDirection: vec4f,
}

@group(0) @binding(0) var sceneEnvironment: texture_cube<f32>;
@group(0) @binding(1) var sceneSampler: sampler;
@group(0) @binding(2) var<uniform> radiance: RadianceUniforms;

@fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let height = max(radiance.faceAndHeight.w, 0.0);
  let outerRadius = radiance.radiiAndLighting.x;
  let innerRadius = radiance.radiiAndLighting.y;
  let atmosphereHeight = outerRadius - innerRadius;
  let radius = innerRadius + height;
  let origin = normalize(radiance.position.xyz) * radius;
  let cubeDirection = cubeFaceDirection(uv, radiance.faceAndHeight.xyz);
  let local = vec3f(cubeDirection.x, -cubeDirection.z, cubeDirection.y);
  let direction = normalize((radiance.enuToWorld * vec4f(local, 0.0)).xyz);
  let halfB = radius * dot(direction, radiance.enuToWorld[2].xyz);
  let c = height * (2.0 * innerRadius + height);
  let discriminant = halfB * halfB - c;
  let hitsGround = halfB < 0.0 && discriminant >= 0.0;
  let groundDistance = c / max(0.00001, -halfB + sqrt(max(discriminant, 0.0)));
  let rayLength = select(outerRadius, max(0.00001, groundDistance), hitsGround);
  let position = origin + direction * rayLength;

  var light = normalize(position);
  if radiance.radiiAndLighting.z == 1.0 {
    light = radiance.lightDirection.xyz;
  } else if radiance.radiiAndLighting.z == 2.0 {
    light = radiance.sunDirection.xyz;
  }

  let scattering = integrateAtmosphere(origin, direction, rayLength, light, innerRadius, radiance.rayleigh, radiance.mie);
  let scattered = shiftColor(
    atmosphereColor(scattering, dot(direction, light), radiance.sky.x, radiance.sky.y),
    radiance.shift.xyz,
  );
  let fraction = clamp(height / atmosphereHeight, 0.0, 1.0);
  let skyOpacity = select(
    0.0,
    clamp((1.0 - fraction) * scattering.transmittance, 0.0, 1.0),
    length(scattered) > 0.0000001,
  );
  let lookup = (transpose(radiance.temeToWorld) * vec4f(direction, 0.0)).xyz;
  let environment = textureSampleLevel(sceneEnvironment, sceneSampler, lookup, 0.0);
  let background = mix(radiance.background.rgb, environment.rgb, environment.a);
  let intensity = radiance.adjustments.w;
  let sky = mix(background, scattered * intensity, skyOpacity);
  let visibility = max(dot(light, normalize(origin)), 0.05);
  let ground = radiance.ground.rgb * radiance.ground.a * (vec3f(intensity * visibility) + scattered);
  var color = select(sky, mix(ground, scattered, fraction), hitsGround);
  color *= radiance.adjustments.x;
  let luminance = dot(color, vec3f(0.2125, 0.7154, 0.0721));
  color = mix(vec3f(luminance), color, radiance.adjustments.y);
  color = pow(max(color, vec3f(0.0)), vec3f(radiance.adjustments.z * radiance.sky.w));
  let alpha = select(1.0, mix(1.0, scattering.transmittance, fraction), hitsGround);
  return vec4f(color, alpha);
}
