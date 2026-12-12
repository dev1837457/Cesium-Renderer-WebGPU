import { defined } from "@cesium/core";
import DrawCommand from "../Renderer/DrawCommand.js";
import RenderState from "../Renderer/RenderState.js";

/**
 * @private
 */
function DerivedCommand() {}

function getDepthOnlyRenderState(scene, renderState) {
  const cache = scene._depthOnlyRenderStateCache;

  const cachedDepthOnlyState = cache[renderState.id];
  if (defined(cachedDepthOnlyState)) {
    return cachedDepthOnlyState;
  }

  const rs = RenderState.getState(renderState);
  rs.depthMask = true;
  rs.colorMask = {
    red: false,
    green: false,
    blue: false,
    alpha: false,
  };

  const depthOnlyState = RenderState.fromCache(rs);
  cache[renderState.id] = depthOnlyState;

  return depthOnlyState;
}

DerivedCommand.createDepthOnlyDerivedCommand = function (
  scene,
  command,
  _context,
  result = {},
) {
  // Preserve material coverage and depth while masking all color writes.
  const depthOnly = DrawCommand.shallowClone(command, result.depthOnlyCommand);
  depthOnly.renderState = getDepthOnlyRenderState(scene, command.renderState);
  result.depthOnlyCommand = depthOnly;
  return result;
};

DerivedCommand.createLogDepthCommand = function (
  command,
  _context,
  result = {},
) {
  result.command = DrawCommand.shallowClone(command, result.command);
  return result;
};

function getPickRenderState(scene, renderState) {
  const cache = scene.picking.pickRenderStateCache;
  const cachedPickState = cache[renderState.id];
  if (defined(cachedPickState)) {
    return cachedPickState;
  }

  const rs = RenderState.getState(renderState);
  rs.blending.enabled = false;

  // Turns on depth writing for opaque and translucent passes
  // Overlapping translucent geometry on the globe surface may exhibit z-fighting
  // during the pick pass which may not match the rendered scene. Once
  // terrain is on by default and ground primitives are used instead
  // this will become less of a problem.
  rs.depthMask = true;

  const pickState = RenderState.fromCache(rs);
  cache[renderState.id] = pickState;
  return pickState;
}

DerivedCommand.createPickDerivedCommand = function (
  scene,
  command,
  context,
  result = {},
) {
  const program = command.shaderProgram.getPickProgram();
  if (program === undefined) {
    return undefined;
  }
  const pick = DrawCommand.shallowClone(command, result.pickCommand);
  pick.shaderProgram = program;
  pick.renderState = getPickRenderState(scene, command.renderState);
  // Point and billboard programs use fixed bindings and native topologies.
  // Material and model programs may still need draw-time texture variants.
  if (
    program.precompilePick &&
    (result.warmProgram !== program ||
      result.warmLayout !== pick.vertexArray.layouts ||
      result.warmState !== pick.renderState)
  ) {
    context.precompilePickPipeline(pick);
    result.warmProgram = program;
    result.warmLayout = pick.vertexArray.layouts;
    result.warmState = pick.renderState;
  }
  result.pickCommand = pick;
  return result;
};

/**
 * Derives the command used during a snapping pass (see Scene#snap). Identical
 * in structure to the pick derived command, but the fragment shader writes the
 * float snap payload (DrawCommand.snapId) into the RGBA32F snap framebuffer
 * instead of the RGBA8 pick color.
 *
 * @private
 */
DerivedCommand.createSnapDerivedCommand = function (scene, command, result) {
  const snapProgram = command.shaderProgram.getSnapProgram();
  if (!defined(snapProgram)) {
    return undefined;
  }

  if (!defined(result)) {
    result = {};
  }

  const shader = result.snapCommand?.shaderProgram;
  const renderState = result.snapCommand?.renderState;

  result.snapCommand = DrawCommand.shallowClone(command, result.snapCommand);

  if (!defined(shader) || result.shaderProgramId !== command.shaderProgram.id) {
    result.snapCommand.shaderProgram = snapProgram;
    result.snapCommand.renderState = getPickRenderState(
      scene,
      command.renderState,
    );
    result.shaderProgramId = command.shaderProgram.id;
  } else {
    result.snapCommand.shaderProgram = shader;
    result.snapCommand.renderState = renderState;
  }

  return result;
};

DerivedCommand.createPickMetadataDerivedCommand = function (
  scene,
  command,
  _context,
  result = {},
) {
  const program = command.shaderProgram.getMetadataPickProgram(
    command.pickedMetadataInfo,
  );
  if (program === undefined) {
    return undefined;
  }
  const pick = DrawCommand.shallowClone(command, result.pickMetadataCommand);
  pick.shaderProgram = program;
  pick.renderState = getPickRenderState(scene, command.renderState);
  result.pickMetadataCommand = pick;
  return result;
};

DerivedCommand.createHdrCommand = function (command, _context, result = {}) {
  result.command = DrawCommand.shallowClone(command, result.command);
  return result;
};

export default DerivedCommand;
