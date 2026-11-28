import { Cartesian3, Cartesian4, Matrix4 } from "@cesium/core";
import BindGroupCache from "../Renderer/BindGroupCache.js";
import Buffer from "../Renderer/Buffer.js";
import coverageShader from "../Shaders/WebGPU/ClassificationCoverage.js";
import windowToEye from "../Shaders/WebGPU/WindowToEye.js";
import createPrimitiveShaderProgram from "./PrimitiveShaderProgram.js";
import SceneMode from "./SceneMode.js";
import createSurfaceMaterial from "./SurfaceMaterial.js";

const componentsPerInstance = 36;
const scratchVec3 = new Cartesian3();
const scratchVec4 = new Cartesian4();
const scratchInverseProjection = new Matrix4();
const coverageValues = new Float32Array(44);
const coverageBindings = new BindGroupCache(1);

function packAttribute(
  primitive,
  index,
  name,
  values,
  offset,
  cartesian,
  scratch,
) {
  const location = primitive._batchTableAttributeIndices[name];
  if (location !== undefined) {
    const value = primitive._batchTable.getBatchedAttribute(
      index,
      location,
      scratch,
    );
    cartesian.pack(value, values, offset);
  }
}

function createCoverageBuffer(primitive, context) {
  const values = new Float32Array(
    primitive._pickIds.length * componentsPerInstance,
  );
  for (let i = 0; i < primitive._pickIds.length; i++) {
    const offset = i * componentsPerInstance;
    packAttribute(
      primitive,
      i,
      "southWest_HIGH",
      values,
      offset,
      Cartesian3,
      scratchVec3,
    );
    packAttribute(
      primitive,
      i,
      "southWest_LOW",
      values,
      offset + 4,
      Cartesian3,
      scratchVec3,
    );
    packAttribute(
      primitive,
      i,
      "eastward",
      values,
      offset + 8,
      Cartesian3,
      scratchVec3,
    );
    packAttribute(
      primitive,
      i,
      "northward",
      values,
      offset + 12,
      Cartesian3,
      scratchVec3,
    );
    packAttribute(
      primitive,
      i,
      "sphericalExtents",
      values,
      offset + 16,
      Cartesian4,
      scratchVec4,
    );
    packAttribute(
      primitive,
      i,
      "planes2D_HIGH",
      values,
      offset + 20,
      Cartesian4,
      scratchVec4,
    );
    packAttribute(
      primitive,
      i,
      "planes2D_LOW",
      values,
      offset + 24,
      Cartesian4,
      scratchVec4,
    );
    packAttribute(
      primitive,
      i,
      "uvMinAndExtents",
      values,
      offset + 28,
      Cartesian4,
      scratchVec4,
    );
    packAttribute(
      primitive,
      i,
      "uMaxVmax",
      values,
      offset + 32,
      Cartesian4,
      scratchVec4,
    );

    const rotation = primitive._batchTableAttributeIndices.longitudeRotation;
    if (rotation !== undefined) {
      values[offset + 3] = primitive._batchTable.getBatchedAttribute(
        i,
        rotation,
      );
    }
  }
  return Buffer.createStorageBuffer({ context, typedArray: values });
}

function bindClassificationCoverage(pipeline, context, coverage) {
  const state = context.uniformState;
  const values = coverageValues;
  Matrix4.inverse(state.projection, scratchInverseProjection);
  Matrix4.pack(scratchInverseProjection, values, 0);
  Matrix4.pack(state.inverseView, values, 16);
  const viewport = state.viewportCartesian4;
  values[32] = viewport.x;
  values[33] = context.framebufferHeight - viewport.y - viewport.w;
  values[34] = viewport.z;
  values[35] = viewport.w;
  values[36] = state.log2FarDepthFromNearPlusOne;
  values[37] = state.currentFrustum.y;
  values[38] = state.frameState.mode === SceneMode.SCENE3D ? 1.0 : 0.0;
  values[39] =
    state.frameState.mapProjection.ellipsoid.maximumRadius * 2.0 * Math.PI;
  values[40] = state.frameState.highDynamicRange ? state.gamma : 0.0;
  const uniforms = context.allocateUniformBuffer(values);

  const depth = state.globeDepthTexture ?? context.defaultTexture;
  const entries = [
    { binding: 0, resource: uniforms },
    { binding: 1, resource: { buffer: coverage._getBuffer() } },
    { binding: 2, resource: depth.view },
  ];
  return coverageBindings.get(context.device, pipeline, coverage, entries);
}

/** @private */
function createClassificationShaders(classificationPrimitive, frameState) {
  const primitive = classificationPrimitive._primitive;
  const appearance = classificationPrimitive.appearance;
  const extruded = classificationPrimitive._extruded;

  const stencil = createPrimitiveShaderProgram(
    primitive,
    frameState,
    appearance,
    false,
    {
      extruded,
      entryPoint: "classifyStencil",
    },
  );
  const stencilIgnoreShow = createPrimitiveShaderProgram(
    primitive,
    frameState,
    appearance,
    false,
    {
      extruded,
      ignoreShow: true,
      entryPoint: "classifyStencil",
    },
  );

  const covered = classificationPrimitive._needs2DShader;
  const coverage = covered
    ? createCoverageBuffer(primitive, frameState.context)
    : undefined;
  function createFillProgram(pick) {
    const kind = pick ? "Pick" : "Color";
    if (!covered) {
      return createPrimitiveShaderProgram(
        primitive,
        frameState,
        appearance,
        false,
        { extruded, entryPoint: `classify${kind}` },
      );
    }

    const surfaceMaterial = pick
      ? undefined
      : createSurfaceMaterial(appearance.material, 2);
    const fragmentColor =
      surfaceMaterial === undefined
        ? "sampleMaterial(input)"
        : `${surfaceMaterial.functionName}(remapUv(instance, surface.uv)${
            surfaceMaterial.lighting ? ", surface.positionEC" : ""
          }) * input.color`;
    return createPrimitiveShaderProgram(
      primitive,
      frameState,
      appearance,
      false,
      {
        extruded,
        surfaceMaterial,
        entryPoint: `classifyCovered${kind}`,
        coverageSource: `${windowToEye}\n${coverageShader.replace("CLASSIFICATION_COLOR", fragmentColor)}`,
        bindCoverage: (pipeline, context) =>
          bindClassificationCoverage(pipeline, context, coverage),
      },
    );
  }

  return {
    stencil,
    stencilIgnoreShow,
    color: createFillProgram(false),
    pick: createFillProgram(true),
    coverage,
  };
}

export default createClassificationShaders;
