import {
  BoundingSphere,
  Cartesian2,
  Cartesian3,
  VerticalExaggeration,
} from "@cesium/core";

/**
 * The vertical exaggeration pipeline stage transforms the vertex
 * positions based on the values of {@link Scene#verticalExaggeration} and
 * {@link Scene#verticalExaggerationRelativeHeight}
 *
 * @namespace VerticalExaggerationPipelineStage
 *
 * @private
 */
const VerticalExaggerationPipelineStage = {
  name: "VerticalExaggerationPipelineStage", // Helps with debugging
};

const scratchExaggerationUniform = new Cartesian2();

/**
 * Supplies the scale and reference height to the native vertex shader.
 *
 * @param {PrimitiveRenderResources} renderResources The render resources for the primitive
 * @param {ModelComponents.Primitive} primitive The primitive to be rendered
 * @param {FrameState} frameState The frame state.
 * @private
 */
VerticalExaggerationPipelineStage.process = function (
  renderResources,
  primitive,
  frameState,
) {
  const { uniformMap } = renderResources;
  uniformMap.u_verticalExaggerationAndRelativeHeight = function () {
    return Cartesian2.fromElements(
      frameState.verticalExaggeration,
      frameState.verticalExaggerationRelativeHeight,
      scratchExaggerationUniform,
    );
  };
};

const exaggeratedCenterScratch = new Cartesian3();

// A tightened depth frustum must still contain the displaced vertices.
VerticalExaggerationPipelineStage.updateBounds = function (
  sourceSphere,
  modelMatrix,
  frameState,
  result,
) {
  BoundingSphere.transform(sourceSphere, modelMatrix, result);
  const scale = frameState.verticalExaggeration;
  const exaggeratedCenter = VerticalExaggeration.getPosition(
    result.center,
    frameState.mapProjection.ellipsoid,
    scale,
    frameState.verticalExaggerationRelativeHeight,
    exaggeratedCenterScratch,
  );
  const distance = Cartesian3.distance(exaggeratedCenter, result.center);
  result.radius += distance + 2.0 * Math.abs(scale - 1.0) * result.radius;
};

export default VerticalExaggerationPipelineStage;
