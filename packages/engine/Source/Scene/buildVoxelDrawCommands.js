import { PrimitiveType } from "@cesium/core";
import BlendingState from "./BlendingState.js";
import DrawCommand from "../Renderer/DrawCommand.js";
import Pass from "../Renderer/Pass.js";
import RenderState from "../Renderer/RenderState.js";
import createVoxelShaderProgram from "./VoxelShaderProgram.js";

/** @private */
function buildVoxelDrawCommands(primitive, context) {
  const shaderProgram = createVoxelShaderProgram(primitive, context);
  const renderState = RenderState.fromCache({
    depthMask: false,
    blending: BlendingState.PRE_MULTIPLIED_ALPHA_BLEND,
  });
  const depthTest = primitive._depthTest;
  const drawCommand = new DrawCommand({
    count: 6,
    primitiveType: PrimitiveType.TRIANGLES,
    renderState,
    shaderProgram,
    modelMatrix: primitive._compoundModelMatrix,
    pass: Pass.VOXELS,
    executeInClosestFrustum: true,
    owner: primitive,
    cull: depthTest,
    occlude: depthTest,
  });
  const pickState = RenderState.fromCache({ depthMask: false });
  const pick = DrawCommand.shallowClone(drawCommand, new DrawCommand());
  pick.shaderProgram = shaderProgram.getDerivedProgram("pick", {
    fragmentShaderEntryPoint: "pick",
  });
  pick.renderState = pickState;
  pick.pickOnly = true;
  const pickVoxel = DrawCommand.shallowClone(pick, new DrawCommand());
  pickVoxel.shaderProgram = shaderProgram.getDerivedProgram("pickVoxel", {
    fragmentShaderEntryPoint: "pickVoxel",
  });

  primitive._drawCommand?.shaderProgram.destroy();
  primitive._drawCommand = drawCommand;
  primitive._drawCommandPick = pick;
  primitive._drawCommandPickVoxel = pickVoxel;
}

export default buildVoxelDrawCommands;
