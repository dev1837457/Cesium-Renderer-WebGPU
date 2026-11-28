struct MaterialExtensionUniforms {
  specular: vec4f,
  glossiness: vec4f,
  clearcoat: vec4f,
  anisotropy: vec4f,
  transforms: array<mat4x4f, MATERIAL_TEXTURE_COUNT>,
}

fn tangentFrame(input: VertexOutput, normal: vec3f, uv: vec2f) -> mat3x3f {
  MODEL_AUTHORED_EXTENSION_TANGENT
  let dx = dpdx(input.positionEC);
  let dy = dpdy(input.positionEC);
  let dxUv = dpdx(uv);
  let dyUv = dpdy(uv);
  let side = sign(dxUv.x * dyUv.y - dxUv.y * dyUv.x);
  let tangent = (dx * dyUv.y - dy * dxUv.y) * side;
  let preferred = select(vec3f(0.0, 0.0, 1.0), vec3f(0.0, 1.0, 0.0), abs(normal.z) > 0.9);
  let orthogonal = tangent - normal * dot(normal, tangent);
  let direction = normalize(select(cross(preferred, normal), orthogonal, dot(orthogonal, orthogonal) > 0.000000001));
  return mat3x3f(direction, cross(normal, direction) * select(1.0, side, side != 0.0), normal);
}

fn sampleMaterialExtensions(input: VertexOutput, geometryNormal: vec3f, material: ptr<function, ModelMaterial>) {
  var specular = extensions.specular;
  var glossiness = extensions.glossiness;
  var clearcoat = extensions.clearcoat;
  var coatNormal = geometryNormal;
  var anisotropy = extensions.anisotropy.z;
  var anisotropyDirection = vec2f(1.0, 0.0);
  SAMPLE_MATERIAL_EXTENSIONS
  (*material).specularTint = specular.rgb;
  (*material).specularWeight = specular.a;
  (*material).glossinessReflectance = glossiness.rgb;
  (*material).roughness = select((*material).roughness, 1.0 - glossiness.a, USE_SPECULAR_GLOSSINESS);
  (*material).coatNormal = coatNormal;
  (*material).coat = clearcoat.xy;
  (*material).anisotropy = anisotropy;
  let rotation = extensions.anisotropy.xy;
  let direction = mat2x2f(rotation, vec2f(-rotation.y, rotation.x)) * anisotropyDirection;
  let frame = tangentFrame(input, geometryNormal, ANISOTROPY_UV);
  (*material).anisotropyTangent = normalize(frame * vec3f(direction, 0.0));
}
