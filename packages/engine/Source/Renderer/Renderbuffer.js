import { DeveloperError, destroyObject } from "@cesium/core";
import RenderbufferFormat from "./RenderbufferFormat.js";

const formats = {
  [RenderbufferFormat.RGBA4]: "rgba8unorm",
  [RenderbufferFormat.RGBA8]: "rgba8unorm",
  [RenderbufferFormat.RGBA16F]: "rgba16float",
  [RenderbufferFormat.RGBA32F]: "rgba32float",
  [RenderbufferFormat.RGB5_A1]: "rgba8unorm",
  [RenderbufferFormat.RGB565]: "rgba8unorm",
  [RenderbufferFormat.DEPTH_COMPONENT16]: "depth16unorm",
  [RenderbufferFormat.STENCIL_INDEX8]: "stencil8",
  [RenderbufferFormat.DEPTH_STENCIL]: "depth24plus-stencil8",
  [RenderbufferFormat.DEPTH24_STENCIL8]: "depth24plus-stencil8",
};

/**
 * An attachment-only texture.
 * @private
 */
function Renderbuffer(options = {}) {
  const { context } = options;
  if (context?.device === undefined) {
    throw new DeveloperError(
      "A WebGPU context is required to create a renderbuffer.",
    );
  }
  const limit = context.device.limits.maxTextureDimension2D;
  const format = options.format ?? RenderbufferFormat.RGBA8;
  this.format =
    formats[format] ?? (typeof format === "string" ? format : undefined);
  this.width = options.width ?? context.drawingBufferWidth;
  this.height = options.height ?? context.drawingBufferHeight;
  this.sampleCount = options.numSamples ?? 1;
  if (
    this.format === undefined ||
    ![1, 4].includes(this.sampleCount) ||
    !Number.isSafeInteger(this.width) ||
    this.width < 1 ||
    this.width > limit ||
    !Number.isSafeInteger(this.height) ||
    this.height < 1 ||
    this.height > limit
  ) {
    throw new DeveloperError(
      "Invalid renderbuffer format, dimensions, or sample count.",
    );
  }
  try {
    this.gpuTexture = context.device.createTexture({
      format: this.format,
      size: [this.width, this.height],
      sampleCount: this.sampleCount,
      usage:
        GPUTextureUsage.RENDER_ATTACHMENT |
        (options.sampled ? GPUTextureUsage.TEXTURE_BINDING : 0),
    });
  } catch (error) {
    if (error instanceof TypeError) {
      throw new DeveloperError(`Invalid renderbuffer format: ${this.format}.`);
    }
    throw error;
  }
  this.view = this.gpuTexture.createView();
  if (options.sampled) {
    this.sampleView = this.gpuTexture.createView({
      aspect:
        this.format.startsWith("depth") && this.format.includes("stencil")
          ? "depth-only"
          : "all",
    });
  }
}

Renderbuffer.prototype.isDestroyed = function () {
  return false;
};

Renderbuffer.prototype.destroy = function () {
  this.gpuTexture.destroy();
  return destroyObject(this);
};

export default Renderbuffer;
