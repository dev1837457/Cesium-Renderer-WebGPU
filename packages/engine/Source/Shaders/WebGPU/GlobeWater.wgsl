fn oceanTextureCoordinates(normal: vec3f) -> vec2f {
  return vec2f(atan2(normal.y, normal.x) / 6.28318530718 + 0.5, asin(normal.z) / 3.14159265359 + 0.5);
}

fn shadeOcean(input: SurfaceVertex, color: vec4f, fade: f32) -> vec4f {
  let mask = surfaceWaterMask(input.uv.xy);
  let worldNormal = normalize(input.world * uniforms.inverseRadii.xyz);
  let normal = normalize((uniforms.view * vec4f(worldNormal, 0.0)).xyz);
  let worldEast = vec3f(-input.world.y, input.world.x, 0.0);
  let eastDirection = select(vec3f(0.0, 1.0, 0.0), worldEast, dot(worldEast, worldEast) > 0.0);
  let east = normalize((uniforms.view * vec4f(eastDirection, 0.0)).xyz);
  let north = cross(normal, east);
  let distance = length(input.positionEC);
  let waveIntensity = pow(1.0 - clamp((distance - 70000.0) / 930000.0, 0.0, 1.0), 5.0);
  OCEAN_WAVE_SAMPLE
  let waveNormal = mat3x3f(east, north, normal) * tangentNormal;
  let light = uniforms.lightDirection.xyz;
  let toEye = -input.positionEC / max(distance, 0.0001);
  let highlight = vec3f(0.3, 0.45, 0.6);
  let diffuse = max(dot(light, waveNormal), 0.0) * mask;
  let diffuseHighlight = highlight * diffuse * (1.0 - fade);
  let waveHighlight = highlight * 5.0 * (1.0 - tangentNormal.z) * (1.0 - diffuse) * mask;
  let reflectance = mix(uniforms.oceanOptions.x, 0.5, waveIntensity) * mask;
  var specular = pow(max(dot(reflect(-light, waveNormal), toEye), 0.0), 10.0) * reflectance;
  var rgb = color.rgb;
  if uniforms.atmosphereModes.y != 0.0 {
    specular *= 1.4;
    rgb += 1.7 * (vec3f(0.2) + rgb * 3.3) * (diffuseHighlight + waveHighlight + specular);
  } else {
    rgb += diffuseHighlight + waveHighlight + specular;
  }
  return vec4f(rgb, color.a);
}
