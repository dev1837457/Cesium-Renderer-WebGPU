// Keep the WGSL declaration and its WebGPU layout together so derived
// pipelines can choose layouts from the resources they actually bind.
export function declareUniform(binding, name, type) {
  return {
    source: `@group(0) @binding(${binding}) var<uniform> ${name}: ${type};`,
    layout: { binding, buffer: { type: "uniform" } },
  };
}

export function declareStorage(binding, name, type) {
  return {
    source: `@group(0) @binding(${binding}) var<storage, read> ${name}: ${type};`,
    layout: { binding, buffer: { type: "read-only-storage" } },
  };
}

export function declareTexture(binding, name, viewDimension = "2d") {
  return {
    source: `@group(0) @binding(${binding}) var ${name}: texture_${viewDimension}<f32>;`,
    layout: { binding, texture: { viewDimension, sampleType: "float" } },
  };
}

export function declareSampler(binding, name) {
  return {
    source: `@group(0) @binding(${binding}) var ${name}: sampler;`,
    layout: { binding, sampler: { type: "filtering" } },
  };
}

export default {
  declareUniform,
  declareStorage,
  declareTexture,
  declareSampler,
};
