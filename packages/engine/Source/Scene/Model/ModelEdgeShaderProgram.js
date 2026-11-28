import { Color, Matrix4 } from "@cesium/core";
import Buffer from "../../Renderer/Buffer.js";
import ShaderProgram from "../../Renderer/ShaderProgram.js";
import edgeSource from "../../Shaders/WebGPU/ModelEdge.js";

function createEdgeBindings(pipeline, command, context) {
  const state = context.uniformState;
  const uniforms = command.uniformMap;
  const parameters = new Float32Array(68);
  Matrix4.pack(state.modelViewProjection, parameters, 0);
  Matrix4.pack(state.modelView, parameters, 16);
  const normal = state.normal;
  for (let i = 0; i < 3; i++) {
    parameters.set(
      [normal[3 * i], normal[3 * i + 1], normal[3 * i + 2]],
      32 + 4 * i,
    );
  }
  Color.pack(uniforms.czm_pickColor?.() ?? Color.TRANSPARENT, parameters, 44);
  const color = uniforms.u_baseColorFactor?.();
  parameters.set(
    color === undefined ? [1, 1, 1, 1] : [color.x, color.y, color.z, color.w],
    48,
  );
  Color.pack(uniforms.model_color?.() ?? Color.WHITE, parameters, 52);
  parameters[56] = context.drawingBufferWidth;
  parameters[57] = context.drawingBufferHeight;
  parameters[58] = uniforms.u_lineWidth();
  parameters[59] = uniforms.u_linePattern?.() ?? 65535;
  parameters[60] = state.currentFrustum.x;
  parameters[61] = state.farDepthFromNearPlusOne;
  parameters[62] = state.oneOverLog2FarDepthFromNearPlusOne;
  parameters[63] = state.frameState.useLogDepth ? 1 : 0;
  parameters[64] = uniforms.u_pixelsPerWorld?.() ?? 1;
  const buffer = Buffer.createUniformBuffer({
    context,
    typedArray: parameters,
  });
  context.destroyAfterFrame(buffer);
  return [
    context.device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: buffer._getBuffer() } }],
    }),
  ];
}

/** @private */
function createModelEdgeShaderProgram(resources, context, entryPoint) {
  const locations = resources.edgeGeometry.attributeLocations;
  const attributes = [
    [0, "position: vec3f"],
    [locations.other, "other: vec3f"],
    [locations.normalA, "normalA: vec3f"],
    [locations.normalB, "normalB: vec3f"],
    [locations.type, "edgeType: f32"],
    [locations.side, "side: f32"],
    [locations.featureId, "featureId: f32"],
    [locations.color, "color: vec4f"],
    [locations.cumulativeDistance, "cumulativeDistance: f32"],
  ];
  const declarations = [];
  for (const [index, declaration] of attributes) {
    if (index !== undefined) {
      declarations.push(`@location(${index}) ${declaration},`);
    }
  }
  const source = edgeSource
    .replace("EDGE_ATTRIBUTES", declarations.join("\n    "))
    .replace(
      "EDGE_FEATURE_ID",
      locations.featureId === undefined ? "0u" : "u32(input.featureId) + 1u",
    )
    .replace(
      "EDGE_COLOR",
      locations.color === undefined
        ? "uniforms.color"
        : "select(uniforms.color, input.color, input.color.a >= 0.0)",
    )
    .replace(
      "EDGE_DISTANCE",
      locations.cumulativeDistance === undefined
        ? "8192.0 + select(screen.y, screen.x, abs(direction.x) > abs(direction.y))"
        : "input.cumulativeDistance * uniforms.line.x",
    );
  return new ShaderProgram({
    context,
    vertexShaderSource: source,
    fragmentShaderSource: source,
    vertexShaderEntryPoint: "vertex",
    fragmentShaderEntryPoint: entryPoint,
    pickFragmentEntryPoint: "pick",
    snapFragmentEntryPoint: "snap",
    getBindGroups: createEdgeBindings,
  });
}

export default createModelEdgeShaderProgram;
