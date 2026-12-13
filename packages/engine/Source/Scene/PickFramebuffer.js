import { BoundingRectangle, defined, destroyObject } from "@cesium/core";
import FramebufferManager from "../Renderer/FramebufferManager.js";
import PassState from "../Renderer/PassState.js";

/**
 * @private
 */
function PickFramebuffer(context) {
  // Override per-command states
  const passState = new PassState(context);
  passState.blendingEnabled = false;
  passState.scissorTest = {
    enabled: true,
    rectangle: new BoundingRectangle(),
  };
  passState.viewport = new BoundingRectangle();

  this._context = context;
  this._readbackTimeoutMs = 5000;
  this._fb = new FramebufferManager({
    depthStencil: true,
  });
  this._passState = passState;
  this._framebuffer = undefined;
  this._compact = undefined;
  this._region = undefined;
}

function pickColorView(bytes) {
  // ID targets are RGBA8. Color.fromRgba encodes the unsigned key in native
  // byte order, so one view decodes the entire region without a copy.
  return new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
}

function pickObjectsFromPixels(
  context,
  colors,
  width,
  height,
  centerX,
  centerY,
  limit,
  stride = width,
  offset = 0,
) {
  const radius = Math.max(
    centerX,
    width - centerX - 1,
    centerY,
    height - centerY - 1,
  );
  const length = (2 * radius + 1) ** 2;
  let x = 0;
  let y = 0;
  let dx = 0;
  let dy = -1;

  // Visit the available pixels outward from the cursor, including when
  // the readback rectangle is clipped to the edge of the framebuffer.
  let objects;
  for (let i = 0; i < length; ++i) {
    const column = centerX + x;
    const row = centerY - y;
    if (column >= 0 && column < width && row >= 0 && row < height) {
      // Context allocates IDs starting at one. A cleared pixel has no ID.
      const color = colors[offset + row * stride + column];
      const object =
        color === 0 ? undefined : context.getObjectByPickColor(color);
      if (defined(object)) {
        if (limit === 1) {
          return [object];
        }
        objects ??= new Set();
        objects.add(object);
        if (objects.size >= limit) {
          break;
        }
      }
    }

    // if (top right || bottom left corners) || (top left corner) || (bottom right corner + (1, 0))
    // change spiral direction
    if (x === y || (x < 0 && -x === y) || (x > 0 && x === 1 - y)) {
      const temp = dx;
      dx = -dy;
      dy = temp;
    }

    x += dx;
    y += dy;
  }
  return defined(objects) ? [...objects] : [];
}

PickFramebuffer.prototype.begin = function (
  screenSpaceRectangle,
  viewport,
  framebufferManager = this._fb,
) {
  const context = this._context;
  const { width, height } = viewport;

  BoundingRectangle.clone(
    screenSpaceRectangle,
    this._passState.scissorTest.rectangle,
  );

  // Create or recreate renderbuffers and framebuffer used for picking
  framebufferManager.update(context, width, height);
  this._framebuffer = framebufferManager.framebuffer;
  this._region = undefined;
  this._passState.framebuffer = this._framebuffer;

  this._passState.viewport.width = width;
  this._passState.viewport.height = height;

  return this._passState;
};

// Retain the original projection and pixel scale. A negative viewport origin
// moves the selected pixels onto a small attachment. Align the translation
// to even pixels in WebGPU's top-left coordinates to preserve fragment quads.
const regionSize = 16;
PickFramebuffer.prototype.compactPass = function (passState) {
  const full = this._framebuffer;
  if (
    passState !== this._passState ||
    passState.framebuffer !== full ||
    (full.width <= regionSize && full.height <= regionSize)
  ) {
    return;
  }
  const r = clipRectangle(passState.scissorTest.rectangle, full);
  if (r.width <= 0 || r.height <= 0 || r.width >= regionSize || r.height >= regionSize) {
    return;
  }
  const compact = (this._compact ??= new FramebufferManager({
    depthStencil: true,
    supportsDepthTexture: true,
  }));
  compact.update(this._context, regionSize, regionSize);
  if (!this._context.redirectPendingClear(full, compact.framebuffer)) {
    return;
  }

  const x = r.x - (r.x & 1);
  const y = r.y - ((full.height - r.y) & 1);
  const region = new PassState(this._context);
  region.framebuffer = compact.framebuffer;
  region.blendingEnabled = false;
  region.viewport = new BoundingRectangle(-x, -y, full.width, full.height);
  region.scissorTest = {
    enabled: true,
    rectangle: new BoundingRectangle(r.x - x, r.y - y, r.width, r.height),
  };
  this._region = region;
  return region;
};

function clipRectangle(screenSpaceRectangle, framebuffer) {
  const x = Math.max(0, screenSpaceRectangle.x);
  const y = Math.max(0, screenSpaceRectangle.y);
  const width =
    Math.min(
      framebuffer.width,
      screenSpaceRectangle.x + screenSpaceRectangle.width,
    ) - x;
  const height =
    Math.min(
      framebuffer.height,
      screenSpaceRectangle.y + screenSpaceRectangle.height,
    ) - y;
  const centerX =
    screenSpaceRectangle.x + Math.floor((screenSpaceRectangle.width - 1) / 2);
  const centerY =
    screenSpaceRectangle.y + Math.floor((screenSpaceRectangle.height - 1) / 2);
  return {
    x,
    y,
    width,
    height,
    centerX: Math.min(width - 1, Math.max(0, centerX - x)),
    centerY: Math.min(height - 1, Math.max(0, centerY - y)),
  };
}

/**
 * Reads the pick framebuffer asynchronously and returns objects nearest its center.
 *
 * @param {BoundingRectangle} screenSpaceRectangle
 * @param {number} [limit=1] Maximum number of objects to return.
 * @returns {Promise<object[]>} Picked objects.
 */
PickFramebuffer.prototype.endAsync = async function (
  screenSpaceRectangle,
  limit = 1,
) {
  const framebuffer = this._framebuffer;
  const { x, y, width, height, centerX, centerY } = clipRectangle(
    screenSpaceRectangle,
    framebuffer,
  );
  const context = this._context;
  if (width <= 0 || height <= 0) {
    context.endFrame();
    return [];
  }
  const region = this._region;
  const pixels = await context.readPixels({
    x: region ? x + region.viewport.x : x,
    y: region ? y + region.viewport.y : y,
    width,
    height,
    framebuffer: region?.framebuffer ?? framebuffer,
    timeoutMs: this._readbackTimeoutMs,
  });
  return pickObjectsFromPixels(
    context,
    pickColorView(pixels),
    width,
    height,
    centerX,
    centerY,
    limit,
  );
};

/**
 * Read one ID pass. Resolve contained rectangles directly in the bottom-up
 * buffer using the same clipped, center-out search as an individual pick.
 * @private
 */
PickFramebuffer.prototype.capture = async function (rectangle) {
  const context = this._context;
  const framebuffer = this._framebuffer;
  // Snapshot before the await. Picking shares scratch rectangles across calls.
  const { x, y, width, height } = clipRectangle(rectangle, framebuffer);
  if (width <= 0 || height <= 0) {
    context.endFrame();
    return () => undefined;
  }
  const region = this._region;
  const pixels = await context.readPixels({
    x: region ? x + region.viewport.x : x,
    y: region ? y + region.viewport.y : y,
    width,
    height,
    framebuffer: region?.framebuffer ?? framebuffer,
    timeoutMs: this._readbackTimeoutMs,
  });
  const colors = pickColorView(pixels);
  return function (rect) {
    const r = clipRectangle(rect, framebuffer);
    if (
      r.width <= 0 || r.height <= 0 || r.x < x || r.y < y ||
      r.x + r.width > x + width || r.y + r.height > y + height
    ) {
      return undefined;
    }
    return pickObjectsFromPixels(
      context,
      colors,
      r.width,
      r.height,
      r.centerX,
      r.centerY,
      1,
      width,
      (r.y - y) * width + r.x - x,
    )[0];
  };
};

/**
 * Return a typed array containing the RGBA (byte) components of the
 * pixel that is at the center of the given rectangle.
 *
 * This may, for example, be voxel tile and sample information as rendered
 * by a pickVoxel pass, within a given rectangle. Or it may be the result
 * of a metadata picking rendering pass.
 *
 * @param {BoundingRectangle} screenSpaceRectangle
 * @returns {Promise<Uint8Array>} The RGBA components
 */
PickFramebuffer.prototype.readCenterPixel = async function (
  screenSpaceRectangle,
) {
  const context = this._context;
  const x =
    screenSpaceRectangle.x +
    Math.floor(((screenSpaceRectangle.width ?? 1) - 1) / 2);
  const y =
    screenSpaceRectangle.y +
    Math.floor(((screenSpaceRectangle.height ?? 1) - 1) / 2);
  const framebuffer = this._framebuffer;
  if (x < 0 || y < 0 || x >= framebuffer.width || y >= framebuffer.height) {
    context.endFrame();
    return new Uint8Array(4);
  }
  return context.readPixels({
    x,
    y,
    width: 1,
    height: 1,
    framebuffer,
    timeoutMs: this._readbackTimeoutMs,
  });
};

PickFramebuffer.prototype.isDestroyed = function () {
  return false;
};

PickFramebuffer.prototype.destroy = function () {
  this._compact?.destroy();
  this._fb.destroy();
  return destroyObject(this);
};

export default PickFramebuffer;
