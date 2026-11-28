import { Color, DeveloperError, destroyObject } from "@cesium/core";
import ClearCommand from "./ClearCommand.js";
import DrawCommand from "./DrawCommand.js";
import Framebuffer from "./Framebuffer.js";

/**
 * Executes Cesium's render-to-texture compute commands.
 * @private
 */
function ComputeEngine(context) {
  this._context = context;
}

ComputeEngine.prototype.execute = function (command) {
  command.preExecute?.(command);
  const { outputTexture, vertexArray } = command;
  if (
    outputTexture === undefined ||
    (command.shaderProgram === undefined &&
      command.fragmentShaderSource === undefined)
  ) {
    throw new DeveloperError(
      "Compute commands require an output texture and a WGSL shader.",
    );
  }
  const context = this._context;
  const framebuffer = new Framebuffer({
    colorTextures: [outputTexture],
    destroyAttachments: false,
  });
  const draw =
    command.shaderProgram === undefined
      ? context.createViewportQuadCommand(command.fragmentShaderSource, {
          framebuffer,
          uniformMap: command.uniformMap,
          textureBindings: command.textureBindings,
          uniformBinding: command.uniformBinding,
          bindingKey: command.bindingKey,
        })
      : new DrawCommand({
          framebuffer,
          shaderProgram: command.shaderProgram,
          vertexArray,
          count: vertexArray === undefined ? 3 : undefined,
          uniformMap: command.uniformMap,
        });
  try {
    new ClearCommand({ color: Color.TRANSPARENT, framebuffer }).execute(
      context,
    );
    draw.execute(context);
  } finally {
    framebuffer.destroy();
    if (!command.persists || command.shaderProgram === undefined) {
      context.destroyAfterFrame(draw.shaderProgram);
    }
    if (vertexArray !== undefined && !command.persists) {
      context.destroyAfterFrame(vertexArray);
    }
  }
  command.postExecute?.(outputTexture);
};

ComputeEngine.prototype.isDestroyed = function () {
  return false;
};

ComputeEngine.prototype.destroy = function () {
  return destroyObject(this);
};

export default ComputeEngine;
