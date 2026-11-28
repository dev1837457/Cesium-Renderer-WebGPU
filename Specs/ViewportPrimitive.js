import { defined, destroyObject } from "@cesium/core";
import { Pass, RenderState } from "@cesium/engine";

const ViewportPrimitive = function (fragmentShader, renderState) {
  this._fs = fragmentShader;
  this._renderState = renderState;
  this._command = undefined;
};

ViewportPrimitive.prototype.update = function (frameState) {
  if (!defined(this._command)) {
    this._command = frameState.context.createViewportQuadCommand(this._fs, {
      renderState: this._renderState ?? RenderState.fromCache(),
      pass: Pass.OPAQUE,
    });
  }
  frameState.commandList.push(this._command);
};

ViewportPrimitive.prototype.isDestroyed = function () {
  return false;
};

ViewportPrimitive.prototype.destroy = function () {
  if (defined(this._command)) {
    this._command.shaderProgram =
      this._command.shaderProgram && this._command.shaderProgram.destroy();
  }
  return destroyObject(this);
};
export default ViewportPrimitive;
