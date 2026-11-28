import { Cartesian3, Cartesian4, Matrix4 } from "@cesium/core";
import BindGroupCache from "../Renderer/BindGroupCache.js";
import shadowReceiver from "../Shaders/WebGPU/ShadowReceiver.js";
import depthSampling from "../Shaders/WebGPU/ShadowDepthSampling.js";
import pointSampling from "../Shaders/WebGPU/ShadowPointSampling.js";
import pointCast from "../Shaders/WebGPU/ShadowPointCast.js";

const pointCasterValues = new Float32Array(4);
const pointCasterBindings = new BindGroupCache(1);
const shadowReceiverValues = new Float32Array(100);
const shadowReceiverBindings = new BindGroupCache(1);
const receiverFrames = new WeakMap();

function bindPointCaster(pipeline, command, context) {
  pointCasterValues[0] = command.uniformMap.shadowMap_lightPositionEC().w;
  return pointCasterBindings.get(context.device, pipeline, command, [
    { binding: 0, resource: context.allocateUniformBuffer(pointCasterValues) },
  ]);
}

function getReceiverBuffer(context, map, uniforms) {
  const encoder = context._encoder;
  let frame = receiverFrames.get(encoder);
  if (frame === undefined) {
    frame = new WeakMap();
    receiverFrames.set(encoder, frame);
  }
  let buffers = frame.get(map);
  if (buffers === undefined) {
    buffers = [];
    frame.set(map, buffers);
  }

  const isTerrain = uniforms.shadowMap_isTerrain();
  const index = Number(isTerrain);
  const inverseView = context.uniformState.inverseView;
  const cached = buffers[index];
  // A camera can render more than one viewport with the same shadow map.
  if (
    cached !== undefined &&
    cached.revision === map._uniformRevision &&
    Matrix4.equals(cached.inverseView, inverseView)
  ) {
    return cached.buffer;
  }

  const values = shadowReceiverValues;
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
  values[68] = bias.z;
  values[69] = options.w;
  values[70] = options.z;
  values[71] = cascades;
  values[72] = map.softShadows ? 1.0 : 0.0;
  values[73] = map.debugCascadeColors ? 1.0 : 0.0;
  values[74] = isTerrain ? 1.0 : 0.0;
  values[75] = map.normalOffset ? options.x : 0.0;
  Cartesian3.pack(map._lightDirectionEC, values, 76);
  values[79] = map._isSpotLight || map._isPointLight ? 1.0 : 0.0;
  Cartesian4.pack(map._lightPositionEC, values, 80);
  Matrix4.pack(inverseView, values, 84);
  const buffer = context.allocateUniformBuffer(values);
  buffers[index] = {
    buffer,
    revision: map._uniformRevision,
    inverseView: Matrix4.clone(inverseView, cached?.inverseView),
  };
  return buffer;
}

function bindReceiver(pipeline, command, context) {
  const uniforms = command.uniformMap;
  const map = uniforms.shadowMap_source();
  const texture = map._shadowMapTexture;
  const entries = [
    { binding: 0, resource: texture.view },
    { binding: 1, resource: getReceiverBuffer(context, map, uniforms) },
  ];
  if (map._isPointLight) {
    entries.push({ binding: 2, resource: texture.gpuSampler });
  }
  return shadowReceiverBindings.get(context.device, pipeline, map, entries);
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
