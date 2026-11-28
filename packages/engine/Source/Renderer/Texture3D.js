import {
  Cartesian3,
  DeveloperError,
  PixelDatatype,
  PixelFormat,
  createGuid,
  destroyObject,
} from "@cesium/core";
import Sampler from "./Sampler.js";
import MipmapHint from "./MipmapHint.js";
import { validateVolumeMipmaps } from "./generateVolumeMipmaps.js";
import { bytesPerPixel, getTextureFormat } from "./Texture.js";

/**
 * A sampled 3D texture with optional precomputed mip levels.
 * @private
 */
function Texture3D(options = {}) {
  const { context, source } = options;
  if (context?.device === undefined) {
    throw new DeveloperError(
      "A WebGPU context is required to create a 3D texture.",
    );
  }
  this._context = context;
  this._device = context.device;
  this.id = options.id ?? createGuid();
  this.width = options.width ?? source?.width;
  this.height = options.height ?? source?.height;
  this.depth = options.depth ?? source?.depth;
  this.dimensions = new Cartesian3(this.width, this.height, this.depth);
  this.pixelFormat = options.pixelFormat ?? PixelFormat.RGBA;
  this.pixelDatatype = options.pixelDatatype ?? PixelDatatype.UNSIGNED_BYTE;
  this.format =
    options.format ?? getTextureFormat(this.pixelFormat, this.pixelDatatype);
  this.flipY = options.flipY ?? true;
  this.sampler = options.sampler ?? Sampler.DEFAULT;
  this.mipLevelCount =
    options.mipLevelCount ?? (source?.mipLevels?.length ?? 0) + 1;
  const limits = this._device.limits.maxTextureDimension3D;
  const size = [this.width, this.height, this.depth];
  this._fullMipLevelCount = Math.floor(Math.log2(Math.max(...size))) + 1;
  if (
    size.some(
      (value) => !Number.isSafeInteger(value) || value < 1 || value > limits,
    ) ||
    bytesPerPixel[this.format] === undefined ||
    !Number.isInteger(this.mipLevelCount) ||
    this.mipLevelCount < 1 ||
    this.mipLevelCount > this._fullMipLevelCount
  ) {
    throw new DeveloperError("Unsupported 3D texture size or format.");
  }

  allocateTexture(this, this.mipLevelCount);

  if (source !== undefined) {
    try {
      this.copyFrom({ source });
      for (const [index, arrayBufferView] of (
        source.mipLevels ?? []
      ).entries()) {
        const mipLevel = index + 1;
        this.copyFrom({
          mipLevel,
          source: {
            width: Math.max(1, this.width >> mipLevel),
            height: Math.max(1, this.height >> mipLevel),
            depth: Math.max(1, this.depth >> mipLevel),
            arrayBufferView,
          },
        });
      }
    } catch (error) {
      this.destroy();
      throw error;
    }
  }
}

function allocateTexture(texture, mipLevelCount) {
  let usage =
    GPUTextureUsage.TEXTURE_BINDING |
    GPUTextureUsage.COPY_SRC |
    GPUTextureUsage.COPY_DST;
  if (
    mipLevelCount > 1 &&
    (texture.format.endsWith("unorm") || texture.format.endsWith("float"))
  ) {
    usage |= GPUTextureUsage.RENDER_ATTACHMENT;
  }
  texture.gpuTexture = texture._device.createTexture({
    dimension: "3d",
    size: [texture.width, texture.height, texture.depth],
    format: texture.format,
    mipLevelCount,
    usage,
  });
  texture.view = texture.gpuTexture.createView();
  texture.mipLevelCount = mipLevelCount;
}

Object.defineProperties(Texture3D.prototype, {
  sizeInBytes: {
    get: function () {
      let total = 0;
      for (let level = 0; level < this.mipLevelCount; level++) {
        const width = Math.max(1, this.width >> level);
        const height = Math.max(1, this.height >> level);
        const depth = Math.max(1, this.depth >> level);
        total += width * height * depth * bytesPerPixel[this.format];
      }
      return total;
    },
  },
  gpuSampler: {
    get: function () {
      return this.sampler.getGpuSampler(this._device);
    },
  },
});

Texture3D.prototype.copyFrom = function ({
  source,
  xOffset = 0,
  yOffset = 0,
  zOffset = 0,
  mipLevel = 0,
}) {
  const { width, height, depth, arrayBufferView } = source;
  const target = [this.width, this.height, this.depth].map((size) =>
    Math.max(1, size >> mipLevel),
  );
  if (
    !Number.isSafeInteger(mipLevel) ||
    mipLevel < 0 ||
    mipLevel >= this.mipLevelCount ||
    [width, height, depth].some(
      (size, axis) =>
        !Number.isSafeInteger(size) ||
        size < 1 ||
        !Number.isSafeInteger([xOffset, yOffset, zOffset][axis]) ||
        [xOffset, yOffset, zOffset][axis] < 0 ||
        size + [xOffset, yOffset, zOffset][axis] > target[axis],
    )
  ) {
    throw new DeveloperError(
      "3D texture upload is outside the target subresource.",
    );
  }
  const expandRgb =
    this.pixelFormat === PixelFormat.RGB ||
    this.pixelFormat === PixelFormat.RGB_INTEGER;
  const bytesPerComponent = bytesPerPixel[this.format] / 4;
  let bytesPerRow = expandRgb
    ? width * bytesPerComponent * 3
    : width * bytesPerPixel[this.format];
  const bytesPerSlice = bytesPerRow * height;
  const length = bytesPerSlice * depth;
  if (
    !ArrayBuffer.isView(arrayBufferView) ||
    arrayBufferView.byteLength < length
  ) {
    throw new DeveloperError(
      "3D texture upload does not contain enough source data.",
    );
  }
  let bytes = new Uint8Array(
    arrayBufferView.buffer,
    arrayBufferView.byteOffset,
    length,
  );
  if (!this.flipY) {
    const flipped = new Uint8Array(length);
    for (let layer = 0; layer < depth; layer++) {
      const slice = layer * bytesPerSlice;
      for (let row = 0; row < height; row++) {
        const offset = slice + row * bytesPerRow;
        flipped.set(
          bytes.subarray(offset, offset + bytesPerRow),
          slice + (height - row - 1) * bytesPerRow,
        );
      }
    }
    bytes = flipped;
  }
  if (expandRgb) {
    const pixelSize = bytesPerComponent * 4;
    const sourcePixelSize = bytesPerComponent * 3;
    const expanded = new Uint8Array(width * height * depth * pixelSize);
    const alpha =
      this.pixelDatatype === PixelDatatype.FLOAT
        ? [0, 0, 128, 63]
        : this.pixelDatatype === PixelDatatype.HALF_FLOAT
          ? [0, 60]
          : this.pixelFormat === PixelFormat.RGB_INTEGER
            ? [1, 0, 0, 0].slice(0, bytesPerComponent)
            : [255];
    for (let pixel = 0; pixel < width * height * depth; pixel++) {
      const sourceByte = pixel * sourcePixelSize;
      const destinationByte = pixel * pixelSize;
      expanded.set(
        bytes.subarray(sourceByte, sourceByte + sourcePixelSize),
        destinationByte,
      );
      expanded.set(alpha, destinationByte + sourcePixelSize);
    }
    bytes = expanded;
    bytesPerRow = width * pixelSize;
  }
  this._device.queue.writeTexture(
    {
      texture: this.gpuTexture,
      mipLevel,
      origin: [xOffset, target[1] - yOffset - height, zOffset],
    },
    bytes,
    { bytesPerRow, rowsPerImage: height },
    [width, height, depth],
  );
};

/** Generates mip levels from the current base level. @private */
Texture3D.prototype.generateMipmap = function (hint = MipmapHint.DONT_CARE) {
  if (!MipmapHint.validate(hint)) {
    throw new DeveloperError("An invalid mipmap hint was provided.");
  }
  validateVolumeMipmaps(this._device, this.format);
  if (this._fullMipLevelCount === 1) {
    return;
  }
  const context = this._context;
  if (this.mipLevelCount === 1) {
    const baseTexture = this.gpuTexture;
    allocateTexture(this, this._fullMipLevelCount);
    context.copyTexture(
      { texture: baseTexture },
      { texture: this.gpuTexture },
      [this.width, this.height, this.depth],
    );
    context.destroyAfterFrame(baseTexture);
  }
  context.generateMipmaps(this);
};

Texture3D.prototype.isDestroyed = function () {
  return false;
};

Texture3D.prototype.destroy = function () {
  this._context.destroyAfterFrame(this.gpuTexture);
  return destroyObject(this);
};

export default Texture3D;
