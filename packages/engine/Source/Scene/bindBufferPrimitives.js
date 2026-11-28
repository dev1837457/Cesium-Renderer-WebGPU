import { Cartesian3, Color, ComponentDatatype, Matrix4 } from "@cesium/core";
import Buffer from "../Renderer/Buffer.js";

const bufferPrimitiveUniforms = new Float32Array(60);

function bindBufferPrimitives(pipeline, command, context) {
  const state = context.uniformState;
  const values = bufferPrimitiveUniforms;
  Matrix4.pack(state.projection, values, 0);
  Matrix4.pack(
    command.owner.positionDatatype === ComponentDatatype.DOUBLE
      ? state.modelViewRelativeToEye
      : state.modelView,
    values,
    16,
  );
  Cartesian3.pack(state.encodedCameraPositionMCHigh, values, 32);
  Cartesian3.pack(state.encodedCameraPositionMCLow, values, 36);
  values[40] = state.viewport.width;
  values[41] = state.viewport.height;
  values[42] = state.pixelRatio;
  values[44] = state.currentFrustum.x;
  values[45] = state.farDepthFromNearPlusOne;
  values[46] = state.oneOverLog2FarDepthFromNearPlusOne;
  values[47] = state.frameState.useLogDepth ? 1 : 0;
  const style = command.uniformMap;
  const color = style?.u_color?.();
  const outlineWidth = style?.u_outlineWidth?.() ?? 0.0;
  if (color !== undefined) {
    Color.pack(color, values, 48);
    Color.pack(outlineWidth > 0 ? style.u_outlineColor() : color, values, 52);
  }
  values[56] = (style?.u_pixelSize?.() ?? 0.0) * 0.5;
  values[57] = outlineWidth;
  values[58] = color === undefined ? 0 : 1;
  values[59] = state.frameState.highDynamicRange ? state.gamma : 1.0;
  const buffer = Buffer.createUniformBuffer({ context, typedArray: values });
  context.destroyAfterFrame(buffer);
  return [
    context.device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: buffer._getBuffer() } }],
    }),
  ];
}

export default bindBufferPrimitives;
