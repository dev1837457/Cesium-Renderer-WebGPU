import { PixelDatatype } from "@cesium/core";
import MetadataType from "./MetadataType.js";

const linearTextureSample = /* wgsl */ `
  fn sampleUnfilterableVoxel(texture: texture_3d<f32>, uv: vec3f) -> vec4f {
    let dimensions = vec3i(textureDimensions(texture));
    if (uniforms.stepAndDepth.w != 0.0) {
      let nearest = clamp(vec3i(floor(uv * vec3f(dimensions))), vec3i(0), dimensions - 1);
      return textureLoad(texture, nearest, 0);
    }
    let position = uv * vec3f(dimensions) - 0.5;
    let lower = vec3i(floor(position));
    let fraction = fract(position);
    var result = vec4f(0.0);
    for (var corner = 0u; corner < 8u; corner++) {
      let high = vec3u(corner & 1u, (corner >> 1u) & 1u, corner >> 2u);
      let pixel = clamp(lower + vec3i(high), vec3i(0), dimensions - 1);
      let weight = select(1.0 - fraction, fraction, high != vec3u(0u));
      result += textureLoad(texture, pixel, 0) * (weight.x * weight.y * weight.z);
    }
    return result;
  }
`;

function processVoxelProperties(primitive, context, firstBinding) {
  const { names, types, minimumValues, maximumValues } = primitive.provider;
  const textures = primitive._uniforms.megatextureTextures;
  const bindingEntries = [];
  const declarations = [];
  const metadataFields = [];
  const statisticsFields = [];
  const statisticsValues = [];
  const samples = [];
  let unfilterable = false;
  for (const [index, name] of names.entries()) {
    const count = MetadataType.getComponentCount(types[index]);
    const type = count === 1 ? "f32" : `vec${count}f`;
    const channel = [".r", ".rg", ".rgb", ""][count - 1];
    metadataFields.push(`${name}: ${type},`);
    const fieldType = `PropertyStatistics_${index}`;
    declarations.push(`struct ${fieldType} { min: ${type}, max: ${type}, }`);
    statisticsFields.push(`${name}: ${fieldType},`);
    function statistics(values) {
      const terms = Array.from({ length: count }, (_, component) =>
        Number(values?.[index]?.[component] ?? 0.0).toExponential(8),
      );
      return `${type}(${terms.join(", ")})`;
    }
    statisticsValues.push(
      `${fieldType}(${statistics(minimumValues)}, ${statistics(maximumValues)})`,
    );

    const image = `megatexture${index}`;
    const binding = firstBinding++;
    declarations.push(
      `@group(0) @binding(${binding}) var ${image}: texture_3d<f32>;`,
    );
    bindingEntries.push({ index, binding, sampler: false });
    const filterable =
      textures[index].pixelDatatype !== PixelDatatype.FLOAT ||
      context.device.features.has("float32-filterable");
    if (filterable) {
      const sampler = `megatextureSampler${index}`;
      const samplerBinding = firstBinding++;
      declarations.push(
        `@group(0) @binding(${samplerBinding}) var ${sampler}: sampler;`,
      );
      bindingEntries.push({ index, binding: samplerBinding, sampler: true });
      samples.push(
        `metadata.${name} += textureSampleLevel(${image}, ${sampler}, uv, 0.0)${channel} * sample.weight;`,
      );
    } else {
      unfilterable = true;
      samples.push(
        `metadata.${name} += sampleUnfilterableVoxel(${image}, uv)${channel} * sample.weight;`,
      );
    }
  }
  const source = `
    ${declarations.join("\n")}
    struct Metadata { ${metadataFields.join("\n")} }
    struct MetadataStatistics { ${statisticsFields.join("\n")} }

    ${unfilterable ? linearTextureSample : ""}

    fn getMetadataStatistics() -> MetadataStatistics {
      return MetadataStatistics(${statisticsValues.join(", ")});
    }

    fn sampleMetadata(samples: array<SampleData, SAMPLE_COUNT>) -> Metadata {
      var metadata: Metadata;
      for (var i = 0; i < SAMPLE_COUNT; i++) {
        let sample = samples[i];
        if (sample.weight > 0.0) {
          let uv = megatextureCoordinate(sample);
          ${samples.join("\n")}
        }
      }
      return metadata;
    }
  `;
  return { source, bindingEntries, nextBinding: firstBinding };
}

export default processVoxelProperties;
