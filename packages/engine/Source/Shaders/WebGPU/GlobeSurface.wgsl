struct Uniforms {
  modifiedModelViewProjection: mat4x4f,
  scaleAndBias: mat4x4f,
  modifiedModelView: mat4x4f,
  viewProjection: mat4x4f,
  initialColor: vec4f,
  tileRectangle: vec4f,
  center: vec4f,
  mercator: vec4f,
  geometry: vec4f,
  depth: vec4f,
  exaggeration: vec3f,
  pixelRatio: f32,
  imagery: vec4f,
  tileLimit: vec4f,
  view: mat4x4f,
  lightDirection: vec4f,
  lightColor: vec4f,
  lighting: vec4f,
  lightingFade: vec4f,
  inverseRadii: vec4f,
  clippingMatrix: mat4x4f,
  clippingStyle: vec4f,
  clippingParameters: vec4f,
  clippingProjection: vec4f,
  cameraWorld: vec4f,
  rayleigh: vec4f,
  mie: vec4f,
  atmosphere: vec4f,
  atmosphereLighting: vec4f,
  atmosphereModes: vec4f,
  nightFade: vec4f,
  atmosphereShift: vec4f,
  undergroundColor: vec4f,
  undergroundDistance: vec4f,
  waterMaskTransform: vec4f,
  oceanOptions: vec4f,
  vectorOptions: vec4f,
  vectorProjection: vec4f,
  fillHighlight: vec4f,
  layers: array<ImageryLayer, LAYER_CAPACITY>,
}

struct TerrainVertex {
  TERRAIN_ATTRIBUTES
}

struct SurfaceVertex {
  @builtin(position) position: vec4f,
  @location(0) uv: vec3f,
  @location(1) logarithmicDepth: f32,
  @location(2) positionEC: vec3f,
  @location(3) normalEC: vec3f,
  @location(4) world: vec3f,
  @location(5) rayleigh: vec3f,
  @location(6) mie: vec3f,
  @location(7) transmittance: f32,
  @location(8) height: f32,
}

struct SurfaceFragment {
  @location(0) color: vec4f,
  @builtin(frag_depth) depth: f32,
}

@group(0) @binding(0) var<uniform> uniforms: Uniforms;

fn terrainSlope(world: vec3f, normalEC: vec3f) -> f32 {
  let up = normalize(world * uniforms.inverseRadii.xyz);
  let upEC = normalize((uniforms.view * vec4f(up, 0.0)).xyz);
  return acos(clamp(dot(upEC, normalize(normalEC)), -1.0, 1.0));
}

fn terrainAspect(world: vec3f, normalEC: vec3f) -> f32 {
  let up = normalize(world * uniforms.inverseRadii.xyz);
  let east = normalize(vec3f(-up.y, up.x, 0.0));
  let north = cross(up, east);
  let normal = normalize(normalEC);
  let x = dot(normal, (uniforms.view * vec4f(east, 0.0)).xyz);
  let y = dot(normal, (uniforms.view * vec4f(north, 0.0)).xyz);
  return fract(atan2(y, x) / 6.283185307 + 1.0);
}

IMAGERY_BINDINGS

fn decompress(value: f32) -> vec2f {
  let x = floor(value / 4096.0);
  return vec2f(x, value - x * 4096.0) / 4095.0;
}

CLIPPING_PLANES_FUNCTION

fn clippingDistance(positionEC: vec3f) -> f32 {
  CLIP_DISTANCE
}

fn clipGlobePolygon(uv: vec2f) {
  CLIP_POLYGON_BODY
}

fn mercatorY(y: f32) -> f32 {
  let mercator = uniforms.mercator;
  if (uniforms.imagery.w == 0.0 || mercator.y - mercator.x <= 0.003068) {
    return y;
  }
  let latitude = clamp(mix(mercator.x, mercator.y, y), -1.4844222, 1.4844222);
  let sinLatitude = sin(latitude);
  return (0.5 * log((1.0 + sinLatitude) / (1.0 - sinLatitude)) - mercator.z) * mercator.w;
}

fn atmosphereLight(position: vec3f) -> vec3f {
  return normalize(select(position, uniforms.atmosphereLighting.xyz, uniforms.atmosphereLighting.w != 0.0));
}

fn groundScattering(position: vec3f) -> AtmosphereScattering {
  let ray = position - uniforms.cameraWorld.xyz;
  let rayLength = length(ray);
  return integrateAtmosphere(
    uniforms.cameraWorld.xyz, ray / max(rayLength, 0.0001), rayLength,
    atmosphereLight(position), length(position), uniforms.rayleigh, uniforms.mie,
  );
}

@vertex fn vertex(input: TerrainVertex) -> SurfaceVertex {
  TERRAIN_DECODE
  let worldPosition = position + uniforms.center.xyz;
  let terrainNormal = TERRAIN_NORMAL;
  let normalEC = (uniforms.view * vec4f(terrainNormal, 0.0)).xyz;
  let mode = uniforms.geometry.w;
  let rectangle = uniforms.tileRectangle;
  let planarPosition = mix(rectangle.xy, rectangle.zw, vec2f(uv.x, mercatorY(uv.y)));
  var clip: vec4f;
  var positionEC: vec3f;
  if (mode == 3.0) {
    clip = uniforms.modifiedModelViewProjection * vec4f(position, 1.0);
    positionEC = (uniforms.modifiedModelView * vec4f(position, 1.0)).xyz;
  } else if (mode == 0.0) {
    let world = mix(vec3f(height, planarPosition), worldPosition, uniforms.geometry.z);
    positionEC = (uniforms.view * vec4f(world, 1.0)).xyz;
    clip = uniforms.viewProjection * vec4f(world, 1.0);
  } else {
    let planarHeight = select(height, 0.0, mode == 2.0);
    let projected = vec4f(planarHeight, planarPosition, 1.0);
    positionEC = (uniforms.modifiedModelView * projected).xyz;
    clip = uniforms.modifiedModelViewProjection * projected;
  }

  if (uniforms.depth.w != 0.0) {
    clip.z = clamp(clip.z, -abs(clip.w), abs(clip.w));
  }
  clip.z = (clip.z + clip.w) * 0.5;
  var scattering = AtmosphereScattering(vec3f(0.0), vec3f(0.0), 0.0);
  let usesAtmosphere = uniforms.atmosphere.z != 0.0 || uniforms.atmosphere.w != 0.0;
  if usesAtmosphere && uniforms.atmosphereModes.x == 0.0 {
    scattering = groundScattering(worldPosition);
  }
  return SurfaceVertex(clip, vec3f(uv, webMercatorT), clip.w - uniforms.depth.x + 1.0,
    positionEC, normalEC, worldPosition, scattering.rayleigh, scattering.mie, scattering.transmittance, height);

}

fn applyGroundAtmosphere(input: SurfaceVertex, baseColor: vec3f, fade: f32) -> vec3f {
  var scattering = AtmosphereScattering(input.rayleigh, input.mie, input.transmittance);
  if uniforms.atmosphereModes.x != 0.0 {
    scattering = groundScattering(input.world);
  }
  let shift = uniforms.atmosphereShift.xyz;
  if any(shift != vec3f(0.0)) {
    scattering.rayleigh = shiftColor(scattering.rayleigh, shift);
    scattering.mie = shiftColor(scattering.mie, shift);
  }
  let light = atmosphereLight(input.world);
  let ray = normalize(input.world - uniforms.cameraWorld.xyz);
  let cosine = dot(ray, light);
  let atmosphere = atmosphereColor(scattering, cosine, uniforms.atmosphere.y, uniforms.atmosphere.x);
  let useHDR = uniforms.atmosphereModes.y != 0.0;

  if uniforms.atmosphere.z != 0.0 {
    var fogColor = atmosphere;
    if uniforms.atmosphereLighting.w != 0.0 {
      let darken = clamp(dot(normalize(uniforms.cameraWorld.xyz), light), uniforms.atmosphereModes.w, 1.0);
      fogColor *= darken;
    }
    if !useHDR {
      fogColor = pow(toneMap(fogColor), vec3f(1.0 / uniforms.nightFade.w));
    }
    let distance = length(input.positionEC) * uniforms.nightFade.z;
    let modifier = uniforms.atmosphereModes.z;
    let fog = 1.0 - exp(-((modifier * distance + modifier) * (distance * (1.0 + modifier))));
    return mix(baseColor, fogColor, fog);
  }

  let transmittance = 0.5 + clamp(1.0 - scattering.transmittance, 0.0, 1.0);
  var result = baseColor + atmosphere * transmittance;
  if uniforms.atmosphereLighting.w != 0.0 {
    let fadeOut = uniforms.nightFade.y;
    let sunlit = clamp((fadeOut - uniforms.lightingFade.z) / max(fadeOut - uniforms.nightFade.x, 1.0), 0.05, 1.0);
    let darken = clamp(dot(normalize(input.world), light), 0.0, 1.0);
    result = mix(mix(atmosphere, result, darken), result, sunlit);
  }
  if !useHDR {
    result = vec3f(1.0) - exp(-2.0 * result);
  } else {
    let intensity = dot(result, vec3f(0.2125, 0.7154, 0.0721));
    result = mix(vec3f(intensity), result, 1.6);
  }
  return mix(baseColor, result, fade);
}

GLOBE_WATER_FUNCTION
GLOBE_MATERIAL_FUNCTIONS

fn surfaceWaterMask(uv: vec2f) -> f32 {
  SURFACE_WATER_MASK
}

fn fragmentColorOutput(input: SurfaceVertex, frontFacing: bool) -> SurfaceFragment {
  clipGlobePolygon(input.uv.xy);
  let clipDistance = clippingDistance(input.positionEC);
  let lambert = max(0.0, dot(normalize(input.normalEC), uniforms.lightDirection.xyz));
  let usesDayNightLighting = uniforms.lighting.x != 0.0 && uniforms.lighting.y == 0.0;
  let nightBlend = select(0.0, 1.0 - clamp(lambert * 5.0, 0.0, 1.0), usesDayNightLighting);
  var color = uniforms.initialColor;
  IMAGERY_LAYERS
  let fade = clamp((uniforms.lightingFade.z - uniforms.lightingFade.x) /
    max(1.0, uniforms.lightingFade.y - uniforms.lightingFade.x), 0.0, 1.0);
  SHADE_OCEAN
  SHADE_GLOBE_MATERIAL
  if uniforms.lighting.x != 0.0 {
    let dayNight = mix(1.0, clamp(lambert * 5.0 + 0.3, 0.0, 1.0), fade);
    let vertexLighting = clamp(lambert * uniforms.lighting.z + uniforms.lighting.w, 0.0, 1.0);
    let intensity = select(dayNight, vertexLighting, uniforms.lighting.y != 0.0);
    color = vec4f(color.rgb * uniforms.lightColor.rgb * intensity, color.a);
  }
  let eyeScale = select(-input.positionEC.z, 1.0, uniforms.clippingProjection.x != 0.0);
  let pixelSize = max(uniforms.clippingParameters.z, uniforms.clippingParameters.w) * eyeScale;
  if clipDistance > 0.0 && clipDistance < pixelSize * uniforms.clippingStyle.a {
    color = vec4f(uniforms.clippingStyle.rgb, 1.0);
  }
  if (uniforms.imagery.y != 0.0 && !insideRectangle(input.uv.xy, uniforms.tileLimit)) {
    discard;
  }
  color = vec4f(mix(color.rgb, uniforms.fillHighlight.rgb, uniforms.fillHighlight.a), color.a);
  if frontFacing && (uniforms.atmosphere.z != 0.0 || (uniforms.atmosphere.w != 0.0 && fade > 0.0)) {
    color = vec4f(applyGroundAtmosphere(input, color.rgb, fade), color.a);
  }
  if !frontFacing && uniforms.undergroundColor.a > 0.0 {
    let range = uniforms.undergroundDistance;
    let distance = max(length(input.positionEC) - max(uniforms.cameraWorld.w, 0.0), 0.0);
    let fraction = clamp((distance - range.x) / max(range.z - range.x, 0.000001), 0.0, 1.0);
    let alpha = mix(range.y, range.w, fraction) * uniforms.undergroundColor.a;
    color = vec4f(mix(color.rgb, uniforms.undergroundColor.rgb, alpha), alpha + color.a * (1.0 - alpha));
  }
  SHADE_DRAPED_VECTORS
  return SurfaceFragment(color, surfaceDepth(input));
}

fn surfaceDepth(input: SurfaceVertex) -> f32 {
  if uniforms.depth.w == 0.0 {
    return input.position.z;
  }
  let eyeDepth = input.logarithmicDepth;
  if eyeDepth <= 0.9999999 || eyeDepth > uniforms.depth.y {
    discard;
  }
  return log2(eyeDepth) * uniforms.depth.z;
}


@fragment fn fragment(input: SurfaceVertex, @builtin(front_facing) frontFacing: bool) -> SurfaceFragment {
  return fragmentColorOutput(input, frontFacing);
}


@fragment fn castShadow(input: SurfaceVertex) {
  clipGlobePolygon(input.uv.xy);
  _ = clippingDistance(input.positionEC);
}
