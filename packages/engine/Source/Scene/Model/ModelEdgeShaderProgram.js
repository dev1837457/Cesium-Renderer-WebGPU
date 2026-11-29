import { Cartesian3, Color, Matrix4 } from "@cesium/core";
import ShaderProgram from "../../Renderer/ShaderProgram.js";
import exaggerateModelHeight from "../../Shaders/WebGPU/ExaggerateModelHeight.js";
import SceneMode from "../SceneMode.js";
import edgeSource from "../../Shaders/WebGPU/ModelEdge.js";

const eyeToEnuScratch = new Matrix4();

function createEdgeBindings(
  pipeline,
  command,
  context,
  hasVerticalExaggeration,
) {
  const state = context.uniformState;
  const uniforms = command.uniformMap;
  const parameters = new Float32Array(hasVerticalExaggeration ? 104 : 68);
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
  if (hasVerticalExaggeration) {
    const exaggeration = uniforms.u_verticalExaggerationAndRelativeHeight();
    Matrix4.pack(state.projection, parameters, 68);
    Matrix4.pack(
      Matrix4.fromRotationTranslation(
        state.eyeToEnu,
        Cartesian3.ZERO,
        eyeToEnuScratch,
      ),
      parameters,
      84,
    );
    parameters[100] = state.eyeEllipsoidCurvature.x;
    parameters[101] = state.eyeEllipsoidCurvature.y;
    parameters[102] = state.eyeHeight;
    parameters[103] =
      state.frameState.mode === SceneMode.SCENE3D ? exaggeration.x : 1.0;
    parameters[65] = exaggeration.y;
  }
  const buffer = context.allocateUniformBuffer(parameters);
  return [
    context.device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: buffer }],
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
  const hasVerticalExaggeration =
    resources.uniformMap.u_verticalExaggerationAndRelativeHeight !== undefined;
  const source = (
    hasVerticalExaggeration
      ? `${exaggerateModelHeight}\n${edgeSource}`
      : edgeSource
  )
    .replace(
      "EDGE_EXAGGERATION_UNIFORMS",
      hasVerticalExaggeration
        ? "projection: mat4x4f, eyeToEnu: mat4x4f, ellipsoid: vec4f,"
        : "",
    )
    .replace(
      "EDGE_EXAGGERATION_POSITIONS",
      hasVerticalExaggeration
        ? `if uniforms.ellipsoid.w != 1.0 {
             let exaggeration = vec2f(uniforms.ellipsoid.w, uniforms.line.y);
             eye = vec4f(exaggerateModelHeight(
               eye.xyz, uniforms.eyeToEnu, uniforms.ellipsoid.xy, uniforms.ellipsoid.z, exaggeration,
             ), 1.0);
             otherEye = vec4f(exaggerateModelHeight(
               otherEye.xyz, uniforms.eyeToEnu, uniforms.ellipsoid.xy, uniforms.ellipsoid.z, exaggeration,
             ), 1.0);
             clip = uniforms.projection * eye;
             otherClip = uniforms.projection * otherEye;
           }`
        : "",
    )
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
    getBindGroups(pipeline, command, context) {
      return createEdgeBindings(
        pipeline,
        command,
        context,
        hasVerticalExaggeration,
      );
    },
  });
}

export default createModelEdgeShaderProgram;
