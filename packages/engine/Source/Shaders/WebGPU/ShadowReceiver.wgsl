struct ShadowUniforms {
  matrices: array<mat4x4f, 4>,
  cascadeFar: vec4f,
  options: vec4f,
  flags: vec4f,
  lightDirection: vec4f,
  lightPosition: vec4f,
  inverseView: mat4x4f,
}

@group(1) @binding(1) var<uniform> shadow: ShadowUniforms;

SHADOW_SAMPLING

fn shadowMultiplier(positionEC: vec3f, normalEC: vec3f) -> vec3f {
  let depth = -positionEC.z;
  let numberOfCascades = u32(shadow.options.w);
  var cascade = 0u;
  if numberOfCascades > 1u {
    if depth > shadow.cascadeFar.w {
      return vec3f(1.0);
    }
    while cascade < numberOfCascades - 1u && depth > shadow.cascadeFar[cascade] {
      cascade++;
    }
  }

  let lightDirection = select(shadow.lightDirection.xyz,
    normalize(shadow.lightPosition.xyz - positionEC), shadow.lightDirection.w != 0.0);
  let towardLight = clamp(dot(normalEC, lightDirection), 0.0, 1.0);
  let offset = normalEC * shadow.flags.w * (1.0 - towardLight);
  let bias = shadow.options.x * select(1.0, max(depth * 0.01, 1.0), shadow.flags.z != 0.0);
  var visibility = sampleShadow(positionEC, offset, cascade, bias);
  visibility = max(visibility, shadow.options.y);
  if numberOfCascades > 1u {
    let maximumDistance = shadow.options.z;
    let fade = clamp((depth - maximumDistance * 0.8) / max(maximumDistance * 0.2, 1.0), 0.0, 1.0);
    visibility = mix(visibility, 1.0, fade);
  }

  var tint = vec3f(1.0);
  if shadow.flags.y != 0.0 && numberOfCascades > 1u {
    let cascadeColors = array<vec3f, 4>(
      vec3f(1.0, 0.6, 0.6), vec3f(0.6, 1.0, 0.6),
      vec3f(0.6, 0.6, 1.0), vec3f(1.0, 1.0, 0.6),
    );
    tint = cascadeColors[cascade];
  }
  return visibility * tint;
}
