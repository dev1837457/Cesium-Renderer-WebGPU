@group(1) @binding(0) var pointShadowTexture: texture_cube<f32>;
@group(1) @binding(2) var pointShadowSampler: sampler;

fn sampleShadow(positionEC: vec3f, offset: vec3f, cascade: u32, bias: f32) -> f32 {
  let directionEC = positionEC - shadow.lightPosition.xyz;
  let distance = length(directionEC);
  let radius = shadow.lightPosition.w;
  if distance >= radius || distance < 0.000001 {
    return 1.0;
  }
  let directionWC = (shadow.inverseView * vec4f(directionEC / distance, 0.0)).xyz;
  // The shadow cameras use the cube's lower-left raster origin. Reverse each
  // face's vertical sampling axis for WebGPU's upper-left attachments.
  let axes = abs(directionWC);
  let isYFace = axes.y > max(axes.x, axes.z);
  let cubeDirection = select(
    directionWC * vec3f(1.0, -1.0, 1.0),
    directionWC * vec3f(1.0, 1.0, -1.0),
    isYFace,
  );
  let stored = textureSampleLevel(pointShadowTexture, pointShadowSampler, cubeDirection, 0.0);
  let closest = dot(stored, vec4f(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0));
  return select(0.0, 1.0, distance / radius - bias <= closest);
}
