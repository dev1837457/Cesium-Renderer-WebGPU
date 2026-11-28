struct FabricMaterialInput {
  st: vec2f,
  normalEC: vec3f,
  positionToEyeEC: vec3f,
  height: f32,
  pixelRatio: f32,
  world: vec3f,
  terrainNormalEC: vec3f,
}

struct FabricMaterialComponents {
  diffuse: vec3f,
  specular: f32,
  shininess: f32,
  normal: vec3f,
  emission: vec3f,
  alpha: f32,
}

fn defaultFabricMaterial(input: FabricMaterialInput) -> FabricMaterialComponents {
  return FabricMaterialComponents(vec3f(0.0), 0.0, 1.0, input.normalEC, vec3f(0.0), 1.0);
}

fn fabricTextureUv(st: vec2f) -> vec2f {
  let uv = fract(st);
  return vec2f(uv.x, 1.0 - uv.y);
}

fn fabricMappedNormal(input: FabricMaterialInput, slope: vec2f, strength: f32) -> vec3f {
  let uvX = dpdx(input.st);
  let uvY = dpdy(input.st);
  let positionX = -dpdx(input.positionToEyeEC);
  let positionY = -dpdy(input.positionToEyeEC);
  let determinant = uvX.x * uvY.y - uvY.x * uvX.y;
  if abs(determinant) < 0.00000001 {
    return input.normalEC;
  }
  let tangent = normalize((positionX * uvY.y - positionY * uvX.y) / determinant);
  let bitangent = normalize((positionY * uvX.x - positionX * uvY.x) / determinant);
  let normal = vec3f(slope, clamp(1.0 - strength, 0.1, 1.0));
  return normalize(mat3x3f(tangent, bitangent, input.normalEC) * normal);
}

fn renderFabricMaterial(st: vec2f, positionEC: vec3f) -> vec4f {
  return renderFabricMaterialAtHeight(st, positionEC, 0.0, 1.0, vec3f(0.0), vec3f(0.0));
}

fn renderFabricMaterialAtHeight(st: vec2f, positionEC: vec3f, height: f32, pixelRatio: f32, world: vec3f, terrainNormalEC: vec3f) -> vec4f {
  let normal = cross(dpdy(positionEC), dpdx(positionEC));
  let normalEC = select(vec3f(0.0, 0.0, 1.0), normalize(normal), dot(normal, normal) > 0.0);
  let input = FabricMaterialInput(st, normalEC, -positionEC, height, pixelRatio, world, terrainNormalEC);
  let material = renderFabricNode0(input);
  FABRIC_COLOR
}
