struct SplatAttributes {
  positionMC: vec3f,
  positionWC: vec3f,
  positionEC: vec3f,
  normalEC: vec3f,
  color_0: vec4f,
  SPLAT_FEATURE_FIELDS
}

struct FragmentInput {
  attributes: SplatAttributes,
}

struct ModelMaterial {
  diffuse: vec3f,
  alpha: f32,
  normalEC: vec3f,
  occlusion: f32,
  emissive: vec3f,
}

SPLAT_FEATURE_BINDING

SPLAT_FRAGMENT_SHADER

fn shadeCustomSplat(input: SplatVertexOutput, alpha: f32) -> vec4f {
  let positionEC = input.positionEC;
  let positionMC = (uniforms.inverseModelView * vec4f(positionEC, 1.0)).xyz;
  let positionWC = (uniforms.inverseView * vec4f(positionEC, 1.0)).xyz;
  let normal = vec3f(0.0, 0.0, 1.0);
  let attributes = SplatAttributes(positionMC, positionWC, positionEC, normal, vec4f(input.color.rgb, alpha), SPLAT_FEATURE_VALUES);
  var material = ModelMaterial(input.color.rgb, alpha, normal, 1.0, vec3f(0.0));
  fragmentMain(FragmentInput(attributes), &material);
  let opacity = clamp(material.alpha, 0.0, 1.0);
  return vec4f(max(material.diffuse + material.emissive, vec3f(0.0)) * opacity, opacity);
}
