fn index1DTo3DTexCoord(index: i32) -> vec3f {
  let tileCounts = uniforms.megatextureTileCounts.xyz;
  let tilesPerSlice = tileCounts.x * tileCounts.y;
  let z = index / tilesPerSlice;
  let inSlice = index % tilesPerSlice;
  let y = inSlice / tileCounts.x;
  let x = inSlice % tileCounts.x;
  return vec3f(f32(x), f32(y), f32(z)) / vec3f(tileCounts);
}

fn megatextureCoordinate(sample: SampleData) -> vec3f {
  let origin = index1DTo3DTexCoord(sample.megatextureIndex);
  let dimensions = vec3f(uniforms.inputDimensions.xyz);
  let offset = clamp(sample.inputCoordinate, vec3f(0.5), dimensions - 0.5);
  let uv = origin + offset / dimensions / vec3f(uniforms.megatextureTileCounts.xyz);
  return vec3f(uv.x, 1.0 - uv.y, uv.z);
}

fn getSampleIndex(sample: SampleData) -> i32 {
  let dimensions = uniforms.inputDimensions.xyz;
  let coordinate = vec3i(floor(clamp(sample.inputCoordinate, vec3f(0.0), vec3f(dimensions) - 0.5)));
  return coordinate.x + dimensions.x * (coordinate.y + dimensions.y * coordinate.z);
}

fn packVoxelPickId(sample: SampleData) -> vec4f {
  let dimensions = uniforms.inputDimensions.xyz;
  let samplesPerTile = dimensions.x * dimensions.y * dimensions.z;
  let id = u32(sample.megatextureIndex * samplesPerTile + getSampleIndex(sample) + 1);
  return vec4f((vec4u(id) >> vec4u(24u, 16u, 8u, 0u)) & vec4u(255u)) / 255.0;
}
