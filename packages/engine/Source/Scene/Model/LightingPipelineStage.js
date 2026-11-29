import { defined } from "@cesium/core";

/**
 * The lighting pipeline stage is responsible for taking a material and rendering
 * it with a lighting model such as physically based rendering (PBR) or unlit
 * shading
 *
 * @namespace LightingPipelineStage
 *
 * @private
 */
const LightingPipelineStage = {
  name: "LightingPipelineStage", // Helps with debugging
};

/**
 * Supplies the optional custom light color to the native model shader.
 *
 * @param {PrimitiveRenderResources} renderResources The render resources for the primitive.
 * @private
 */
LightingPipelineStage.process = function (renderResources) {
  const { model, uniformMap } = renderResources;
  if (defined(model.lightColor)) {
    uniformMap.model_lightColorHdr = function () {
      return model.lightColor;
    };
  }
};

export default LightingPipelineStage;
