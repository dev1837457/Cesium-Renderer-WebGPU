import { Cartesian3, Matrix4 } from "@cesium/core";
import Buffer from "../Renderer/Buffer.js";
import ShaderProgram from "../Renderer/ShaderProgram.js";
import gaussianSplat from "../Shaders/WebGPU/GaussianSplat.js";
import gaussianSplatCustomShader from "../Shaders/WebGPU/GaussianSplatCustomShader.js";
import gaussianSplatSphericalHarmonics from "../Shaders/WebGPU/GaussianSplatSphericalHarmonics.js";
import createCustomShaderUniforms from "./Model/CustomShaderUniforms.js";

const rotationScratch = new Matrix4();

function buildCustomFragment(primitive) {
  const customShader = primitive._customShader;
  const fragment = customShader.fragmentShaderText;
  if (fragment === undefined) {
    return {
      text: "",
      varyings: "",
      values: "",
      rejectedValues: "",
      output: "vec4f(input.color.rgb * alpha, alpha)",
    };
  }

  const featureCount = Math.max(primitive._featureIdCount ?? 0, 1);
  const usesFeatures =
    /\bfeatureId_\d+\b/.test(fragment) && primitive._hasFeatureIds;
  const fields = [];
  const featureValues = [];
  for (let i = 0; i < featureCount; i++) {
    fields.push(`featureId_${i}: i32,`);
    featureValues.push(usesFeatures ? `i32(input.featureIds[${i}])` : "0");
  }
  const customUniforms = createCustomShaderUniforms(customShader, fragment, 4);
  const binding = usesFeatures
    ? "@group(0) @binding(3) var featureIds: texture_2d<u32>;"
    : "";
  const text = gaussianSplatCustomShader
    .replace("SPLAT_FEATURE_FIELDS", fields.join("\n"))
    .replace("SPLAT_FEATURE_VALUES", featureValues.join(", "))
    .replace("SPLAT_FEATURE_BINDING", binding)
    .replace("SPLAT_FRAGMENT_SHADER", `${customUniforms.source}\n${fragment}`);
  let varyings = "@location(3) positionEC: vec3f,";
  let values = ", viewPosition.xyz";
  let rejectedValues = ", vec3f(0.0)";
  if (usesFeatures) {
    varyings += "\n@location(4) @interpolate(flat) featureIds: vec4u,";
    values +=
      ", textureLoad(featureIds, vec2i(i32(splatIndex % textureDimensions(featureIds).x), i32(splatIndex / textureDimensions(featureIds).x)), 0)";
    rejectedValues += ", vec4u(0u)";
  }
  return {
    text,
    varyings,
    values,
    rejectedValues,
    output: "shadeCustomSplat(input, alpha)",
    usesFeatures,
    customUniforms,
  };
}

function createGaussianSplatShaderProgram(primitive, frameState) {
  const hasHarmonics = primitive._sphericalHarmonicsDegree > 0;
  const custom = buildCustomFragment(primitive);
  const source = gaussianSplat
    .replace("SPLAT_CUSTOM_VARYINGS", custom.varyings)
    .replace("SPLAT_CUSTOM_VALUES", custom.values)
    .replace("SPLAT_REJECTED_VALUES", custom.rejectedValues)
    .replace("SPLAT_CUSTOM_SHADER", custom.text)
    .replace("SPLAT_OUTPUT_COLOR", custom.output)
    .replace(
      "SPHERICAL_HARMONICS",
      hasHarmonics ? gaussianSplatSphericalHarmonics : "",
    )
    .replace(
      "APPLY_SPHERICAL_HARMONICS",
      hasHarmonics
        ? "color = vec4f(color.rgb + evaluateSplatHarmonics(splatIndex, viewPosition), color.a);"
        : "",
    );
  const values = new Float32Array(100);
  const unsignedValues = new Uint32Array(values.buffer);
  return new ShaderProgram({
    context: frameState.context,
    vertexShaderSource: source,
    fragmentShaderSource: source,
    vertexShaderEntryPoint: "vertex",
    fragmentShaderEntryPoint: "fragment",
    getBindGroups(pipeline, command, context) {
      const state = context.uniformState;
      Matrix4.pack(state.modelView, values, 0);
      Matrix4.pack(state.projection, values, 16);
      Matrix4.pack(state.inverseView, values, 32);
      Matrix4.pack(
        Matrix4.fromRotationTranslation(
          primitive._shInverseRotation,
          Cartesian3.ZERO,
          rotationScratch,
        ),
        values,
        48,
      );
      const viewport = state.viewport;
      values.set([viewport.x, viewport.y, viewport.width, viewport.height], 64);
      Cartesian3.pack(frameState.camera.positionWC, values, 68);
      values[72] = state.currentFrustum.x;
      values[73] = state.farDepthFromNearPlusOne;
      values[74] = state.oneOverLog2FarDepthFromNearPlusOne;
      values[75] = Number(frameState.useLogDepth);
      values[76] = primitive.splitDirection;
      values[77] = state.splitPosition;
      unsignedValues[80] = primitive._splatRowMask;
      unsignedValues[81] = primitive._splatRowShift;
      unsignedValues[82] = primitive._sphericalHarmonicsDegree;
      if (custom.text !== "") {
        Matrix4.pack(state.inverseModelView, values, 84);
      }
      const buffer = Buffer.createUniformBuffer({
        context,
        typedArray: values,
      });
      context.destroyAfterFrame(buffer);
      const entries = [
        { binding: 0, resource: { buffer: buffer._getBuffer() } },
        { binding: 1, resource: primitive.gaussianSplatTexture.view },
      ];
      if (hasHarmonics) {
        entries.push({
          binding: 2,
          resource: primitive.sphericalHarmonicsTexture.view,
        });
      }
      if (custom.usesFeatures) {
        entries.push({
          binding: 3,
          resource: primitive._splatFeatureIdTexture.view,
        });
      }
      custom.customUniforms?.bind(context, entries);
      return [
        context.device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries,
        }),
      ];
    },
  });
}

export default createGaussianSplatShaderProgram;
