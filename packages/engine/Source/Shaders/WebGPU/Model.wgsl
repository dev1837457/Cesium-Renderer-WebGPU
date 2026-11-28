struct Uniforms {
  modelViewProjection: mat4x4f,
  modelView: mat4x4f,
  normal: mat4x4f,
  baseColor: vec4f,
  pickColor: vec4f,
  lightDirection: vec4f,
  lightColor: vec4f,
  material: vec4f,
  emissive: vec4f,
  depth: vec4f,
  modelColor: vec4f,
  colorOptions: vec4f,
  uvTransforms: array<mat4x4f, 5>,
  projection: mat4x4f,
  instancedModelView: mat4x4f,
  instanceNodeTransform: mat4x4f,
  instancedModelView2D: mat4x4f,
  outlineColor: vec4f,
  vertexColor: vec4f,
  pointParameters: vec4f,
  pointViewport: vec4f,
  clippingPlanesMatrix: mat4x4f,
  clippingEdgeStyle: vec4f,
  clippingParameters: vec4f,
  iblReference: mat4x4f,
  iblFactors: vec4f,
  iblCoefficients: array<vec4f, 9>,
  geodeticEyeToEnu: mat4x4f,
  geodeticEye: vec4f,
  clippingUvTransform: vec4f,
  geodeticCurvature: vec4f,
  featureOptions: vec4u,
  featureTransform: mat4x4f,
  metadataTransform: mat4x4f,
  vectorOptions: vec4f,
  vectorProjection: vec4f,
  vectorUvTransform: vec4f,
  imageryOptions: vec4f,
  silhouetteOptions: vec4f,
  silhouetteColor: vec4f,
  imageryLayers: array<ImageryLayer, IMAGERY_LAYER_CAPACITY>,
  inverseView: mat4x4f,
  renderOptions: vec4f, // tileset time, gamma, HDR, model color enabled
  MODEL_ATMOSPHERE_UNIFORMS
  PLANAR_FILL_UNIFORMS
}

struct ModelVertex {
  MODEL_ATTRIBUTES
}

struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) positionEC: vec3f,
  @location(1) normalEC: vec3f,
  @location(2) color: vec4f,
  @location(3) logDepth: f32,
  @location(4) @interpolate(flat) pickColor: vec4f,
  TEXTURE_COORDINATES
}

struct FragmentOutput {
  @location(0) color: vec4f,
  @builtin(frag_depth) depth: f32,
}

struct ModelMaterial {
  diffuse: vec3f,
  alpha: f32,
  normalEC: vec3f,
  emissive: vec3f,
  metallic: f32,
  roughness: f32,
  occlusion: f32,
  specularTint: vec3f,
  specularWeight: f32,
  glossinessReflectance: vec3f,
  coatNormal: vec3f,
  coat: vec2f,
  anisotropy: f32,
  anisotropyTangent: vec3f,
}

@group(0) @binding(0) var<uniform> uniforms: Uniforms;

TEXTURE_BINDINGS

CLIPPING_PLANES_FUNCTION
GEODETIC_COORDINATES_FUNCTION
CLIPPING_POLYGONS_FUNCTION
DRAPED_VECTOR_FUNCTIONS
MODEL_FEATURE_FUNCTIONS
MODEL_CUSTOM_SHADER
MODEL_MATERIAL_EXTENSIONS
MODEL_ATMOSPHERE_FUNCTION
POINT_STYLE_FUNCTIONS

IMAGE_BASED_LIGHTING_FUNCTION

fn clippingDistance(positionEC: vec3f) -> f32 {
  CLIP_DISTANCE
}

fn translateAndScale(translation: vec3f, scale: vec3f) -> mat4x4f {
  return mat4x4f(
    vec4f(scale.x, 0.0, 0.0, 0.0),
    vec4f(0.0, scale.y, 0.0, 0.0),
    vec4f(0.0, 0.0, scale.z, 0.0),
    vec4f(translation, 1.0),
  );
}

@vertex fn vertex(input: ModelVertex) -> VertexOutput {
  MODEL_DEFORMATION
  var customPointSize = -1.0;
  MODEL_CUSTOM_VERTEX
  let position = vec4f(positionMC, 1.0);
  MODEL_POSITIONS
  let normalEC = MODEL_NORMAL;
  POINT_CLOUD_POSITION
  if uniforms.silhouetteOptions.x > 0.0 {
    MODEL_SILHOUETTE
  }
  if (uniforms.depth.w != 0.0) {
    clip.z = clamp(clip.z, -abs(clip.w), abs(clip.w));
  }
  clip.z = (clip.z + clip.w) * 0.5;
  if uniforms.pointViewport.z != 0.0 && dot(normalEC, -positionEC) < 0.0 {
    clip = vec4f(2.0, 2.0, 0.0, 1.0);
  }
  POINT_STYLE_SHOW
  return VertexOutput(
    clip, positionEC, normalEC, MODEL_COLOR,
    clip.w - uniforms.depth.x + 1.0,
    MODEL_PICK_COLOR,
    TEXTURE_VALUES
  );
}

fn srgbToLinear(color: vec3f) -> vec3f {
  return select(color / 12.92, pow((color + 0.055) / 1.055, vec3f(2.4)), color > vec3f(0.04045));
}

fn getBaseColor(input: VertexOutput) -> vec4f {
  var color = input.color * uniforms.baseColor;
  SAMPLE_BASE_COLOR
  SAMPLE_MODEL_IMAGERY
  return color;
}

fn getDepth(input: VertexOutput) -> f32 {
  if (uniforms.depth.w == 0.0) {
    return input.position.z;
  }
  if (input.logDepth <= 0.9999999 || input.logDepth > uniforms.depth.y) {
    discard;
  }
  return log2(input.logDepth) * uniforms.depth.z;
}

MODEL_AUTHORED_TANGENT_FUNCTION

fn normalFromMap(input: VertexOutput, normal: vec3f, uv: vec2f, mapNormal: vec3f) -> vec3f {
  MODEL_AUTHORED_NORMAL_MAP
  let dx = dpdx(input.positionEC);
  let dy = dpdy(input.positionEC);
  let uvDx = dpdx(uv);
  let uvDy = dpdy(uv);
  let side = sign(uvDx.x * uvDy.y - uvDx.y * uvDy.x);
  let tangent = (dx * uvDy.y - dy * uvDx.y) * side;
  if (dot(tangent, tangent) <= 1.0e-12) {
    return normal;
  }
  let orthogonalTangent = normalize(tangent - normal * dot(normal, tangent));
  let bitangent = cross(normal, orthogonalTangent) * side;
  let local = vec3f(mapNormal.xy * uniforms.colorOptions.y, mapNormal.z);
  return normalize(mat3x3f(orthogonalTangent, bitangent, normal) * local);
}

fn makeModelMaterial(color: vec4f, normal: vec3f, emissive: vec3f, metallic: f32, roughness: f32, occlusion: f32) -> ModelMaterial {
  return ModelMaterial(
    color.rgb, color.a, normal, emissive, metallic, roughness, occlusion,
    vec3f(1.0), 1.0, vec3f(0.0), normal, vec2f(0.0), 0.0, vec3f(1.0, 0.0, 0.0),
  );
}

fn getModelMaterial(input: VertexOutput, facing: bool) -> ModelMaterial {
  let color = getBaseColor(input);
  let geometryNormal = normalize(input.normalEC) * MODEL_FACE_NORMAL;
  var normal = geometryNormal;
  var emissive = uniforms.emissive.xyz;
  var occlusion = 1.0;
  var metallic = uniforms.material.x;
  var roughness = uniforms.material.y;
  SAMPLE_LIGHTING_TEXTURES
  var material = makeModelMaterial(color, normal, emissive, metallic, roughness, occlusion);
  SAMPLE_MODEL_MATERIAL_EXTENSIONS
  MODEL_CUSTOM_FRAGMENT
  return material;
}

fn shade(input: VertexOutput, baseColor: vec3f, material: ModelMaterial) -> vec3f {
  if (uniforms.material.w != 0.0) {
    return MODEL_UNLIT_COLOR;
  }
  let normal = normalize(material.normalEC);
  let light = normalize(uniforms.lightDirection.xyz);
  let view = normalize(-input.positionEC);
  let halfVector = normalize(light + view);
  let noLight = max(dot(normal, light), 0.0);
  let voHalf = max(dot(view, halfVector), 0.0);
  let metallic = clamp(material.metallic, 0.0, 1.0);
  let roughness = clamp(material.roughness, 0.045, 1.0);
  let dielectric = min(vec3f(1.0), vec3f(0.04) * material.specularTint);
  let f0 = select(mix(dielectric, baseColor, metallic), material.glossinessReflectance, USE_SPECULAR_GLOSSINESS);
  let fresnel = material.specularWeight * (f0 + (vec3f(1.0) - f0) * pow(1.0 - voHalf, 5.0));
  let reflectance = max(f0.x, max(f0.y, f0.z));
  let diffuseColor = baseColor * select(1.0 - metallic, 1.0 - reflectance, USE_SPECULAR_GLOSSINESS);
  let diffuse = (vec3f(1.0) - fresnel) * diffuseColor / 3.14159265;
  var specular = microfacetStrength(normal, light, view, halfVector, roughness);
  if material.anisotropy > 0.0 {
    specular = anisotropicStrength(normal, material.anisotropyTangent, light, view, halfVector, roughness, material.anisotropy);
  }
  let reflected = (diffuse + fresnel * specular) * noLight * uniforms.lightColor.xyz;
  let environment = IMAGE_BASED_LIGHTING;
  var color = (reflected + environment) * material.occlusion + material.emissive;
  let coatWeight = clamp(material.coat.x, 0.0, 1.0);
  if coatWeight > 0.0 {
    let coatNormal = normalize(material.coatNormal);
    let coatRoughness = clamp(material.coat.y, 0.045, 1.0);
    let noView = max(dot(coatNormal, view), 0.0);
    let noCoatLight = max(dot(coatNormal, light), 0.0);
    let coatFresnel = 0.04 + 0.96 * pow(1.0 - noView, 5.0);
    let coatStrength = microfacetStrength(coatNormal, light, view, halfVector, coatRoughness);
    let coatEnvironment = COAT_ENVIRONMENT;
    let coat = coatFresnel * coatStrength * noCoatLight * uniforms.lightColor.xyz + coatEnvironment;
    color = color * (1.0 - coatWeight * coatFresnel) + coat * coatWeight;
  }
  return color;
}

fn linearToSrgb(color: vec3f) -> vec3f {
  return select(color * 12.92, 1.055 * pow(color, vec3f(1.0 / 2.4)) - 0.055, color > vec3f(0.0031308));
}

PLANAR_FILL_FUNCTIONS

fn fragmentColorOutput(input: VertexOutput, facing: bool) -> FragmentOutput {
  CLIP_POLYGON
  PLANAR_FILL_ID_PASS
  let clipDistance = clippingDistance(input.positionEC);
  let material = getModelMaterial(input, facing);
  var base = vec4f(material.diffuse, material.alpha);
  APPLY_FEATURE_STYLE
  let colorBlend = uniforms.colorOptions.x;
  if any(featureStyle.rgb != vec3f(1.0)) {
    base = vec4f(mix(base.rgb, featureStyle.rgb, colorBlend), base.a);
  }
  var color = max(MODEL_SHADING, vec3f(0.0));
  MODEL_COLOR_ENCODING
  let hdr = uniforms.renderOptions.z != 0.0;
  let featureTint = select(featureStyle.rgb, pow(featureStyle.rgb, vec3f(uniforms.renderOptions.y)), hdr);
  color *= mix(featureTint, vec3f(1.0), ceil(colorBlend));
  if (base.a < uniforms.material.z) {
    discard;
  }
  COMPOSITE_OUTLINE
  if uniforms.renderOptions.w != 0.0 {
    color = mix(color, uniforms.modelColor.rgb, colorBlend);
    color *= mix(uniforms.modelColor.rgb, vec3f(1.0), ceil(colorBlend));
  }
  let alpha = select(base.a, 1.0, uniforms.colorOptions.w != 0.0);
  var shaded = vec4f(color, alpha * uniforms.modelColor.a * featureStyle.a);
  let eyeScale = select(-input.positionEC.z, 1.0, uniforms.projection[3].w == 1.0);
  let pixelSize = max(uniforms.clippingParameters.z, uniforms.clippingParameters.w) * eyeScale;
  if clipDistance > 0.0 && clipDistance < pixelSize * uniforms.clippingEdgeStyle.a {
    shaded = vec4f(uniforms.clippingEdgeStyle.rgb, 1.0);
  }
  PLANAR_FILL_BACKGROUND
  COMPOSITE_EDGES
  SHADE_DRAPED_VECTORS
  if uniforms.silhouetteOptions.y != 0.0 {
    shaded = uniforms.silhouetteColor;
  }
  MODEL_FOG
  return FragmentOutput(shaded, MODEL_COLOR_DEPTH);
}

fn rejectTransparentPick(input: VertexOutput) {
  CLIP_POLYGON
  _ = clippingDistance(input.positionEC);
  let base = MODEL_COVERAGE;
  let alpha = select(base.a, 1.0, uniforms.colorOptions.w != 0.0);
  let featureAlpha = MODEL_FEATURE_ALPHA;
  if (base.a < uniforms.material.z || alpha * uniforms.modelColor.a * featureAlpha <= 0.0) {
    discard;
  }
}

@fragment fn pick(input: VertexOutput) -> FragmentOutput {
  rejectTransparentPick(input);
  var color = MODEL_FEATURE_PICK;
  PICK_DRAPED_VECTORS
  if all(color == vec4f(0.0)) {
    discard;
  }
  return FragmentOutput(color, getDepth(input));
}

@fragment fn snap(input: VertexOutput) -> FragmentOutput {
  rejectTransparentPick(input);
  var color = MODEL_FEATURE_PICK;
  PICK_DRAPED_VECTORS
  if all(color == vec4f(0.0)) {
    discard;
  }
  let bytes = vec4u(round(color * 255.0));
  let low = bytes.r | (bytes.g << 8u);
  let high = bytes.b | (bytes.a << 8u);
  let payload = vec4f(f32(low), f32(high), 0.0, -input.positionEC.z);
  return FragmentOutput(payload, getDepth(input));
}

@fragment fn fragment(input: VertexOutput, @builtin(front_facing) facing: bool) -> FragmentOutput {
    return fragmentColorOutput(input, facing);
}

@fragment fn oit(input: VertexOutput, @builtin(front_facing) facing: bool) -> TranslucencyOutput {
    let output = fragmentColorOutput(input, facing);
    return encodeTranslucency(output.color, output.depth, input.position.z);
}


@fragment fn castShadow(input: VertexOutput) {
  rejectTransparentPick(input);
}
