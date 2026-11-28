struct MaterialUniforms {
  color: vec4f,
  secondaryColor: vec4f,
  pattern: vec4f,
  options: vec4f,
  offsets: vec4f,
  lightDirection: vec4f,
  lightColor: vec4f,
}

fn sampleMaterialImage(st: vec2f) -> vec4f {
  let uv = fract(st * materialUniforms.pattern.xy);
  return textureSample(materialImage, materialSampler, vec2f(uv.x, 1.0 - uv.y));
}

fn materialColor(st: vec2f) -> vec4f {
  return materialUniforms.color;
}

fn materialImageColor(st: vec2f) -> vec4f {
  return sampleMaterialImage(st) * materialUniforms.color;
}

fn materialImageChannels(st: vec2f) -> vec4f {
  let sample = sampleMaterialImage(st);
  let channels = vec3u(materialUniforms.options.xyz);
  return vec4f(sample[channels.x], sample[channels.y], sample[channels.z], 1.0);
}

fn materialAlphaMap(st: vec2f) -> vec4f {
  let sample = sampleMaterialImage(st);
  return vec4f(0.0, 0.0, 0.0, sample[u32(materialUniforms.options.x)]);
}

fn surfaceNormal(positionEC: vec3f) -> vec3f {
  let toEye = normalize(-positionEC);
  let face = normalize(cross(dpdy(positionEC), dpdx(positionEC)));
  return select(-face, face, dot(face, toEye) >= 0.0);
}

fn materialNormal(st: vec2f, positionEC: vec3f, tangentNormal: vec3f) -> vec3f {
  let uvX = dpdx(st);
  let uvY = dpdy(st);
  let positionX = dpdx(positionEC);
  let positionY = dpdy(positionEC);
  let normal = surfaceNormal(positionEC);
  let determinant = uvX.x * uvY.y - uvY.x * uvX.y;
  if (abs(determinant) < 0.00000001) {
    return normal;
  }
  let tangent = normalize((positionX * uvY.y - positionY * uvX.y) / determinant);
  let bitangent = normalize((positionY * uvX.x - positionX * uvY.x) / determinant);
  return normalize(mat3x3f(tangent, bitangent, normal) * tangentNormal);
}

fn lightMaterial(diffuse: vec3f, emission: vec3f, specular: f32, shininess: f32,
  normal: vec3f, positionEC: vec3f, alpha: f32) -> vec4f {
  if (materialUniforms.lightDirection.w != 0.0) {
    return vec4f(diffuse + emission, alpha);
  }
  let eyeDiffuse = max(normal.z, 0.0) + max(normal.y, 0.0) * materialUniforms.lightColor.w;
  let reflection = reflect(-materialUniforms.lightDirection.xyz, normal);
  let highlight = pow(max(dot(reflection, normalize(-positionEC)), 0.0), shininess);
  let light = materialUniforms.lightColor.xyz;
  return vec4f(0.5 * diffuse * (vec3f(1.0) + eyeDiffuse * light) + emission +
    specular * highlight * light, alpha);
}

fn materialSpecularMap(st: vec2f, positionEC: vec3f) -> vec4f {
  let specular = sampleMaterialImage(st)[u32(materialUniforms.options.x)];
  return lightMaterial(vec3f(0.0), vec3f(0.0), specular, 1.0, surfaceNormal(positionEC), positionEC, 1.0);
}

fn materialBumpMap(st: vec2f, positionEC: vec3f) -> vec4f {
  let dimensions = vec2f(textureDimensions(materialImage));
  let channel = u32(materialUniforms.options.x);
  let height = sampleMaterialImage(st)[channel];
  let right = sampleMaterialImage(st + vec2f(1.0 / dimensions.x, 0.0))[channel];
  let top = sampleMaterialImage(st + vec2f(0.0, 1.0 / dimensions.y))[channel];
  let z = clamp(1.0 - materialUniforms.pattern.z, 0.1, 1.0);
  let normal = materialNormal(st, positionEC, normalize(vec3f(height - right, height - top, z)));
  return lightMaterial(vec3f(0.01), vec3f(0.0), 0.0, 1.0, normal, positionEC, 1.0);
}

fn materialNormalMap(st: vec2f, positionEC: vec3f) -> vec4f {
  let texel = sampleMaterialImage(st);
  let channel = vec2u(materialUniforms.options.xy);
  let xy = vec2f(texel[channel.x], texel[channel.y]) * 2.0 - 1.0;
  let z = clamp(1.0 - materialUniforms.pattern.z, 0.1, 1.0);
  let normal = materialNormal(st, positionEC, normalize(vec3f(xy, z)));
  return lightMaterial(vec3f(0.0), vec3f(0.0), 0.0, 1.0, normal, positionEC, 1.0);
}

fn materialWater(st: vec2f, positionEC: vec3f) -> vec4f {
  let frequency = materialUniforms.pattern.x;
  let time = materialUniforms.pattern.y;
  let amplitude = max(materialUniforms.pattern.z, 0.000001);
  let fade = max(1.0, length(positionEC) * frequency * materialUniforms.options.x / 10000000000.0);
  let mask = textureSample(materialImage, materialSampler, vec2f(st.x, 1.0 - st.y)).r;
  let noise = sampleWaterNormal(waterNormalMap, waterNormalSampler, st * frequency, time);
  let ripple = vec3f(noise.xy / fade, noise.z / amplitude);
  let tangentNormal = normalize(mix(vec3f(0.0, 0.0, 50.0), ripple, mask));
  let normal = materialNormal(st, positionEC, tangentNormal);
  let water = mix(materialUniforms.secondaryColor, materialUniforms.color, mask);
  let diffuse = water.rgb + 0.1 * max(tangentNormal.z, 0.0);
  return lightMaterial(diffuse, vec3f(0.0), materialUniforms.pattern.w, 10.0, normal, positionEC, water.a * mask);
}

fn materialRimLighting(st: vec2f, positionEC: vec3f) -> vec4f {
  let normal = surfaceNormal(positionEC);
  let width = max(materialUniforms.pattern.x, 0.000001);
  let rim = smoothstep(1.0 - width, 1.0, 1.0 - dot(normal, normalize(-positionEC)));
  let color = materialUniforms.color;
  let rimColor = materialUniforms.secondaryColor;
  return lightMaterial(color.rgb, rimColor.rgb * rim, 0.0, 1.0, normal, positionEC, mix(color.a, rimColor.a, rim));
}

fn materialAntialias(value: f32, distance: f32, fuzz: f32) -> vec4f {
  let first = materialUniforms.color;
  let second = materialUniforms.secondaryColor;
  let current = mix(first, second, value);
  return mix((first + second) * 0.5, current, sqrt(smoothstep(0.0, fuzz, distance)));
}

fn materialStripe(st: vec2f) -> vec4f {
  let coordinate = mix(st.x, st.y, materialUniforms.options.x);
  let phase = fract((coordinate - materialUniforms.pattern.y) * (0.5 * materialUniforms.pattern.x));
  let border = min(phase, min(abs(phase - 0.5), 1.0 - phase));
  return materialAntialias(step(0.5, phase), border, 0.1);
}

fn materialCheckerboard(st: vec2f) -> vec4f {
  let position = st * materialUniforms.pattern.xy;
  let cell = floor(position);
  let parity = fract((cell.x + cell.y) * 0.5) * 2.0;
  let phase = fract(position);
  let border = min(phase, 1.0 - phase);
  return materialAntialias(parity, min(border.x, border.y), 0.03);
}

fn materialDot(st: vec2f) -> vec4f {
  let distance = length(fract(st * materialUniforms.pattern.xy) - 0.5);
  return mix(materialUniforms.color, materialUniforms.secondaryColor, smoothstep(0.3, 0.32, distance));
}

fn materialGrid(st: vec2f) -> vec4f {
  let count = materialUniforms.pattern.xy;
  let phase = fract(count * st - materialUniforms.offsets.xy);
  let border = min(phase, 1.0 - phase);
  let derivative = max(max(abs(dpdx(st)), abs(dpdy(st))) * count, vec2f(0.000001));
  let thickness = materialUniforms.options.xy;
  let fades = smoothstep(derivative * thickness, derivative * (thickness + 1.2), border);
  let tint = materialUniforms.color;
  return vec4f(tint.rgb, tint.a * mix(1.0, materialUniforms.options.z, min(fades.x, fades.y)));
}

fn materialFade(st: vec2f) -> vec4f {
  let time = materialUniforms.pattern.xy;
  let distance = abs(time - st);
  let periodic = min(distance, min(abs(time - st - 1.0), abs(time - st + 1.0)));
  let path = select(distance, periodic, materialUniforms.options.z != 0.0);
  let amount = clamp(path / max(materialUniforms.pattern.z, 0.000001), vec2f(0.0), vec2f(1.0));
  let fraction = length(amount * materialUniforms.options.xy);
  return mix(materialUniforms.color, materialUniforms.secondaryColor, fraction);
}
