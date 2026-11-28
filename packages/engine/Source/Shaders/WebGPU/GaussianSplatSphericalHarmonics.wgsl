@group(0) @binding(2) var harmonicsTexture: texture_2d<u32>;

fn loadHarmonicsCoefficient(splatIndex: u32, index: u32) -> vec3f {
  let coefficientCount = array<u32, 3>(3u, 8u, 15u);
  let count = coefficientCount[uniforms.textureLayout.z - 1u];
  let splatsPerRow = textureDimensions(harmonicsTexture).x / count;
  let column = (splatIndex % splatsPerRow) * count + index;
  let row = splatIndex / splatsPerRow;
  let packed = textureLoad(harmonicsTexture, vec2i(i32(column), i32(row)), 0).rg;
  return vec3f(unpack2x16float(packed.x), unpack2x16float(packed.y).x);
}

fn evaluateSplatHarmonics(splatIndex: u32, viewPosition: vec4f) -> vec3f {
  let worldPosition = (uniforms.inverseView * viewPosition).xyz;
  let viewDirection = normalize(
    (uniforms.inverseModelRotation * vec4f(worldPosition - uniforms.cameraPosition.xyz, 0.0)).xyz
  );
  let x = viewDirection.x;
  let y = viewDirection.y;
  let z = viewDirection.z;
  let degree = uniforms.textureLayout.z;
  var result = 0.48860251 * (
    -y * loadHarmonicsCoefficient(splatIndex, 0u) +
     z * loadHarmonicsCoefficient(splatIndex, 1u) -
     x * loadHarmonicsCoefficient(splatIndex, 2u)
  );
  if (degree < 2u) {
    return result;
  }
  let xx = x * x;
  let yy = y * y;
  let zz = z * z;
  result +=
    1.09254843 * x * y * loadHarmonicsCoefficient(splatIndex, 3u) -
    1.09254843 * y * z * loadHarmonicsCoefficient(splatIndex, 4u) +
    0.315391565 * (2.0 * zz - xx - yy) * loadHarmonicsCoefficient(splatIndex, 5u) -
    1.09254843 * x * z * loadHarmonicsCoefficient(splatIndex, 6u) +
    0.546274215 * (xx - yy) * loadHarmonicsCoefficient(splatIndex, 7u);
  if (degree < 3u) {
    return result;
  }
  return result
    - 0.59004358 * y * (3.0 * xx - yy) * loadHarmonicsCoefficient(splatIndex, 8u)
    + 2.890611442 * x * y * z * loadHarmonicsCoefficient(splatIndex, 9u)
    - 0.45704579 * y * (4.0 * zz - xx - yy) * loadHarmonicsCoefficient(splatIndex, 10u)
    + 0.373176332 * z * (2.0 * zz - 3.0 * xx - 3.0 * yy) * loadHarmonicsCoefficient(splatIndex, 11u)
    - 0.45704579 * x * (4.0 * zz - xx - yy) * loadHarmonicsCoefficient(splatIndex, 12u)
    + 1.445305721 * z * (xx - yy) * loadHarmonicsCoefficient(splatIndex, 13u)
    - 0.59004358 * x * (xx - 3.0 * yy) * loadHarmonicsCoefficient(splatIndex, 14u);
}
