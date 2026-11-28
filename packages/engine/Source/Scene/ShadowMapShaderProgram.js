import { Cartesian3, Cartesian4, Matrix4 } from "@cesium/core";
import Buffer from "../Renderer/Buffer.js";
import shadowReceiver from "../Shaders/WebGPU/ShadowReceiver.js";
import depthSampling from "../Shaders/WebGPU/ShadowDepthSampling.js";
import pointSampling from "../Shaders/WebGPU/ShadowPointSampling.js";
import pointCast from "../Shaders/WebGPU/ShadowPointCast.js";

function bindUniformBuffer(context, typedArray) {
  const buffer = Buffer.createUniformBuffer({ context, typedArray });
  context.destroyAfterFrame(buffer);
  return { buffer: buffer._getBuffer() };
}

function bindPointCaster(pipeline, command, context) {
  const radius = command.uniformMap.shadowMap_lightPositionEC().w;
  const data = new Float32Array([radius, 0.0, 0.0, 0.0]);
  return context.device.createBindGroup({
    layout: pipeline.getBindGroupLayout(1),
    entries: [{ binding: 0, resource: bindUniformBuffer(context, data) }],
  });
}

function bindReceiver(pipeline, command, context) {
  const map = command.uniformMap.shadowMap_source();
  const uniforms = command.uniformMap;
  const values = new Float32Array(100);
  const cascades = map._numberOfCascades;
  if (cascades > 1) {
    for (let i = 0; i < cascades; i++) {
      Matrix4.pack(map._cascadeMatrices[i], values, i * 16);
    }
    Cartesian4.pack(map._cascadeSplits[1], values, 64);
  } else {
    Matrix4.pack(map._shadowMapMatrix, values, 0);
  }
  const bias = uniforms.shadowMap_texelSizeDepthBiasAndNormalShadingSmooth();
  const options =
    uniforms.shadowMap_normalOffsetScaleDistanceMaxDistanceAndDarkness();
  values.set([bias.z, options.w, options.z, cascades], 68);
  values[72] = map.softShadows ? 1.0 : 0.0;
  values[73] = map.debugCascadeColors ? 1.0 : 0.0;
  values[74] = uniforms.shadowMap_isTerrain() ? 1.0 : 0.0;
  values[75] = map.normalOffset ? options.x : 0.0;
  Cartesian3.pack(map._lightDirectionEC, values, 76);
  values[79] = map._isSpotLight || map._isPointLight ? 1.0 : 0.0;
  Cartesian4.pack(map._lightPositionEC, values, 80);
  Matrix4.pack(context.uniformState.inverseView, values, 84);
  const texture = map._shadowMapTexture;
  const entries = [
    { binding: 0, resource: texture.view },
    { binding: 1, resource: bindUniformBuffer(context, values) },
  ];
  if (map._isPointLight) {
    entries.push({ binding: 2, resource: texture.gpuSampler });
  }
  return context.device.createBindGroup({
    layout: pipeline.getBindGroupLayout(1),
    entries,
  });
}

function shadowBindingLayout(point, cast) {
  const visibility = GPUShaderStage.FRAGMENT;
  if (cast) {
    return [{ binding: 0, visibility, buffer: { type: "uniform" } }];
  }
  const entries = [
    {
      binding: 0,
      visibility,
      texture: point
        ? { sampleType: "float", viewDimension: "cube" }
        : { sampleType: "depth" },
    },
    { binding: 1, visibility, buffer: { type: "uniform" } },
  ];
  if (point) {
    entries.push({ binding: 2, visibility, sampler: { type: "filtering" } });
  }
  return entries;
}

/** @private */
function getShadowCaster(program, map) {
  const point = map._isPointLight;
  const entryPoint = point ? "castPointShadow" : "castShadow";
  if (!program._options.supportsShadows) {
    return undefined;
  }
  const source = point
    ? `${program.fragmentShaderSource}\n${pointCast}\n${program._options.pointShadowCasterSource}`
    : program.fragmentShaderSource;
  return program.getDerivedProgram(entryPoint, {
    fragmentShaderEntryPoint: entryPoint,
    fragmentShaderSource: source,
    additionalBindingLayouts:
      point && program.prepareBindings !== undefined
        ? [shadowBindingLayout(true, true)]
        : undefined,
    getAdditionalBindGroups: point
      ? (pipeline, command, context) => [
          bindPointCaster(pipeline, command, context),
        ]
      : undefined,
    getBindGroups: program.getBindGroups,
  });
}

/** @private */
function getShadowReceiver(program, map) {
  const receive = program._options.shadowReceiverSource;
  if (receive === undefined) {
    return program;
  }
  const source = shadowReceiver.replace(
    "SHADOW_SAMPLING",
    map._isPointLight ? pointSampling : depthSampling,
  );
  return program.getDerivedProgram(
    map._isPointLight ? "receivePointShadow" : "receiveShadow",
    {
      fragmentShaderEntryPoint: "receiveShadow",
      oitFragmentEntryPoint:
        program.oitFragmentEntryPoint === undefined
          ? undefined
          : "receiveShadowOit",
      fragmentShaderSource: `${program.fragmentShaderSource}\n${source}\n${receive}`,
      additionalBindingLayouts:
        program.prepareBindings === undefined
          ? undefined
          : [shadowBindingLayout(map._isPointLight, false)],
      getAdditionalBindGroups: (pipeline, command, context) => [
        bindReceiver(pipeline, command, context),
      ],
    },
  );
}

export default { getShadowCaster, getShadowReceiver };
