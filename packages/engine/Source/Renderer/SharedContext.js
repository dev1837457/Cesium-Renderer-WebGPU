import { DeveloperError, destroyObject } from "@cesium/core";
import Context from "./Context.js";

/**
 * Lets multiple canvas contexts create and share resources on one GPU device.
 * @private
 */
function SharedContext(options = {}) {
  if (options.device === undefined || options.format === undefined) {
    throw new DeveloperError(
      "Await SharedContext.create or provide a GPU device and format.",
    );
  }
  this._options = options;
  this._contexts = new Map();
}

SharedContext.create = function (options = {}) {
  return Context.withDevice(options, ({ ownsDevice, ...deviceOptions }) => {
    const shared = new SharedContext(deviceOptions);
    shared._ownsDevice = ownsDevice;
    return shared;
  });
};

SharedContext.prototype.createSceneContext = function (canvas) {
  if (this._contexts.has(canvas)) {
    throw new DeveloperError("Canvas already has a scene context.");
  }
  const context = new Context(canvas, {
    ...this._options,
    onDestroy: () => {
      this._contexts.delete(canvas);
      if (
        (this._options.autoDestroy ?? true) &&
        this._contexts.size === 0 &&
        !this._destroying
      ) {
        this.destroy();
      }
    },
  });
  this._contexts.set(canvas, context);
  return context;
};

SharedContext.prototype.isDestroyed = function () {
  return false;
};

SharedContext.prototype.destroy = function () {
  this._destroying = true;
  for (const context of this._contexts.values()) {
    context.destroy();
  }
  if (this._ownsDevice) {
    this._options.device.destroy();
  }
  return destroyObject(this);
};

export default SharedContext;
