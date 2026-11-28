struct GlobeMaterialUniforms {
  color: vec4f,
  secondaryColor: vec4f,
  parameters: vec4f,
}

fn elevationContour(input: SurfaceVertex) -> vec4f {
  let spacing = max(materialUniforms.parameters.x, 0.000001);
  let delta = max(abs(dpdx(input.height)), abs(dpdy(input.height)));
  let width = delta * materialUniforms.parameters.y * materialUniforms.parameters.z;
  let coverage = select(0.0, 1.0, fract(input.height / spacing) * spacing < width);
  return vec4f(materialUniforms.color.rgb, materialUniforms.color.a * coverage);
}

fn elevationRamp(input: SurfaceVertex) -> vec4f {
  let heights = materialUniforms.parameters.xy;
  let fraction = clamp((input.height - heights.x) / max(heights.y - heights.x, 0.000001), 0.0, 1.0);
  return textureSample(materialImage, materialSampler, vec2f(fraction, 0.5));
}

fn terrainSlope(input: SurfaceVertex) -> f32 {
  let up = normalize(input.world * uniforms.inverseRadii.xyz);
  let upEC = normalize((uniforms.view * vec4f(up, 0.0)).xyz);
  return acos(clamp(dot(upEC, normalize(input.normalEC)), -1.0, 1.0));
}

fn terrainAspect(input: SurfaceVertex) -> f32 {
  let up = normalize(input.world * uniforms.inverseRadii.xyz);
  let east = normalize(vec3f(-up.y, up.x, 0.0));
  let north = cross(up, east);
  let normal = normalize(input.normalEC);
  let x = dot(normal, (uniforms.view * vec4f(east, 0.0)).xyz);
  let y = dot(normal, (uniforms.view * vec4f(north, 0.0)).xyz);
  return fract(atan2(y, x) / 6.283185307 + 1.0);
}

fn slopeRamp(input: SurfaceVertex) -> vec4f {
  return textureSample(materialImage, materialSampler, vec2f(terrainSlope(input) / 1.570796327, 0.5));
}

fn aspectRamp(input: SurfaceVertex) -> vec4f {
  return textureSample(materialImage, materialSampler, vec2f(terrainAspect(input), 0.5));
}

fn heightAt(index: i32) -> f32 {
  let texel = textureLoad(materialHeights, vec2i(index, 0), 0);
  if (materialUniforms.parameters.x == 0.0) {
    return texel.x;
  }
  return unpackFloat(texel);
}

fn elevationBand(input: SurfaceVertex) -> vec4f {
  let size = i32(textureDimensions(materialHeights).x);
  var below = 0;
  var above = size - 1;
  let height = input.height;
  if (height < heightAt(below) || height > heightAt(above)) {
    return vec4f(0.0);
  }
  while (above - below > 1) {
    let midpoint = (below + above) / 2;
    if (height > heightAt(midpoint)) {
      below = midpoint;
    } else {
      above = midpoint;
    }
  }
  let start = heightAt(below);
  let end = heightAt(above);
  let fraction = select(clamp((height - start) / (end - start), 0.0, 1.0), 1.0, start == end);
  let color = textureSampleLevel(materialImage, materialSampler, vec2f((f32(below) + fraction + 0.5) / f32(size), 0.5), 0.0);
  return vec4f(select(color.rgb, color.rgb / color.a, color.a > 0.0), color.a);
}

fn colorWaterMask(input: SurfaceVertex, mask: f32) -> vec4f {
  return mix(materialUniforms.secondaryColor, materialUniforms.color, mask);
}
