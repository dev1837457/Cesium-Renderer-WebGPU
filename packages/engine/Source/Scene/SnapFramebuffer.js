import {
  BoundingRectangle,
  PixelDatatype,
  PixelFormat,
  defined,
  destroyObject,
} from "@cesium/core";
import FramebufferManager from "../Renderer/FramebufferManager.js";
import PassState from "../Renderer/PassState.js";

/**
 * @private
 */
function SnapFramebuffer(context) {
  const passState = new PassState(context);
  passState.blendingEnabled = false;
  passState.scissorTest = {
    enabled: true,
    rectangle: new BoundingRectangle(),
  };
  passState.viewport = new BoundingRectangle();

  this._context = context;
  this._fb = new FramebufferManager({
    depthStencil: true,
    pixelDatatype: PixelDatatype.FLOAT,
    pixelFormat: PixelFormat.RGBA,
  });
  this._passState = passState;
}

SnapFramebuffer.prototype.begin = function (screenSpaceRectangle, viewport) {
  const context = this._context;
  const { width, height } = viewport;

  BoundingRectangle.clone(
    screenSpaceRectangle,
    this._passState.scissorTest.rectangle,
  );

  this._fb.update(context, width, height);
  this._passState.framebuffer = this._fb.framebuffer;

  this._passState.viewport.width = width;
  this._passState.viewport.height = height;

  return this._passState;
};

SnapFramebuffer.prototype.end = async function (rectangle) {
  const context = this._context;
  const framebuffer = this._fb.framebuffer;
  const x = Math.max(0, rectangle.x);
  const y = Math.max(0, rectangle.y);
  const width = Math.min(framebuffer.width, rectangle.x + rectangle.width) - x;
  const height =
    Math.min(framebuffer.height, rectangle.y + rectangle.height) - y;
  if (width <= 0 || height <= 0) {
    context.endFrame();
    return [];
  }
  const centerX = rectangle.x + Math.floor((rectangle.width - 1) / 2);
  const centerY = rectangle.y + Math.floor((rectangle.height - 1) / 2);
  const pixels = await context.readPixels({ x, y, width, height, framebuffer });
  const results = [];
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const offset = 4 * (row * width + column);
      const pickId = pixels[offset] + pixels[offset + 1] * 65536;
      const object = context.getObjectByPickColor(pickId);
      if (defined(object)) {
        results.push({
          object,
          isEdge: pixels[offset + 2] > 0,
          depth: pixels[offset + 3],
          x: x + column - centerX,
          y: centerY - y - row,
        });
      }
    }
  }
  return results;
};

SnapFramebuffer.prototype.isDestroyed = function () {
  return false;
};

SnapFramebuffer.prototype.destroy = function () {
  this._fb.destroy();
  return destroyObject(this);
};

export default SnapFramebuffer;
