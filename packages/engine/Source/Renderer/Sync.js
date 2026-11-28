import {
  DeveloperError,
  RuntimeError,
  WebGLConstants,
  destroyObject,
} from "@cesium/core";

/**
 * Tracks completion of GPU work that has already been submitted.
 * @private
 */
function Sync(options) {
  const device = options?.context?.device;
  if (device === undefined) {
    throw new DeveloperError("A WebGPU context is required.");
  }

  this._signaled = false;
  this._completion = device.queue.onSubmittedWorkDone().then(() => {
    this._signaled = true;
  });
}

Sync.create = function (options) {
  return new Sync(options);
};

Sync.prototype.getStatus = function () {
  return this._signaled ? WebGLConstants.SIGNALED : WebGLConstants.UNSIGNALED;
};

Sync.prototype.waitForSignal = function (schedulePoll, maxPolls = 10) {
  if (schedulePoll === undefined) {
    return this._completion;
  }

  return new Promise((resolve, reject) => {
    let polls = 0;
    const poll = () => {
      if (this.getStatus() === WebGLConstants.SIGNALED) {
        resolve();
      } else if (polls++ >= maxPolls) {
        reject(new RuntimeError("Wait for signal timeout"));
      } else {
        schedulePoll(poll);
      }
    };
    this._completion.catch(reject);
    schedulePoll(poll);
  });
};

Sync.prototype.isDestroyed = function () {
  return false;
};

Sync.prototype.destroy = function () {
  return destroyObject(this);
};

export default Sync;
