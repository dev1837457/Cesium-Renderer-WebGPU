import MipmapHint from "./MipmapHint.js";
import Sampler from "./Sampler.js";
import {
  Cartesian2,
  Color,
  DeveloperError,
  PixelDatatype,
  PixelFormat,
  createGuid,
} from "@cesium/core";

const sampleTypes = new WeakMap();
const attachmentRevisions = new WeakMap();

const integerFormatChannels = {
  [PixelFormat.RED_INTEGER]: "r",
  [PixelFormat.RG_INTEGER]: "rg",
  [PixelFormat.RGB_INTEGER]: "rgba",
  [PixelFormat.RGBA_INTEGER]: "rgba",
};

const integerFormatTypes = {
  [PixelDatatype.UNSIGNED_BYTE]: "8uint",
  [PixelDatatype.UNSIGNED_SHORT]: "16uint",
  [PixelDatatype.UNSIGNED_INT]: "32uint",
};

const compressedFormats = {
  [PixelFormat.RGB_DXT1]: ["bc1-rgba-unorm", "texture-compression-bc", 8],
  [PixelFormat.RGBA_DXT1]: ["bc1-rgba-unorm", "texture-compression-bc", 8],
  [PixelFormat.RGBA_DXT3]: ["bc2-rgba-unorm", "texture-compression-bc", 16],
  [PixelFormat.RGBA_DXT5]: ["bc3-rgba-unorm", "texture-compression-bc", 16],
  [PixelFormat.RGBA_BC7]: ["bc7-rgba-unorm", "texture-compression-bc", 16],
  [PixelFormat.RGB_ETC1]: ["etc2-rgb8unorm", "texture-compression-etc2", 8],
  [PixelFormat.RGB8_ETC2]: ["etc2-rgb8unorm", "texture-compression-etc2", 8],
  [PixelFormat.RGBA8_ETC2_EAC]: [
    "etc2-rgba8unorm",
    "texture-compression-etc2",
    16,
  ],
  [PixelFormat.RGBA_ASTC]: ["astc-4x4-unorm", "texture-compression-astc", 16],
};

const legacyChannelCounts = {
  [PixelFormat.ALPHA]: 1,
  [PixelFormat.LUMINANCE]: 1,
  [PixelFormat.LUMINANCE_ALPHA]: 2,
};

export function getTextureFormat(pixelFormat, pixelDatatype) {
  const compressed = compressedFormats[pixelFormat];
  if (compressed !== undefined) {
    return compressed[0];
  }
  const integerChannels = integerFormatChannels[pixelFormat];
  const integerType = integerFormatTypes[pixelDatatype];
  if (integerChannels !== undefined && integerType !== undefined) {
    return integerChannels + integerType;
  }
  if (pixelFormat === PixelFormat.RED || pixelFormat === PixelFormat.RG) {
    const prefix = pixelFormat === PixelFormat.RED ? "r" : "rg";
    switch (pixelDatatype) {
      case PixelDatatype.UNSIGNED_BYTE:
        return `${prefix}8unorm`;
      case PixelDatatype.HALF_FLOAT:
        return `${prefix}16float`;
      case PixelDatatype.FLOAT:
        return `${prefix}32float`;
    }
  }
  if (pixelFormat === PixelFormat.RGBA || pixelFormat === PixelFormat.RGB) {
    switch (pixelDatatype) {
      case PixelDatatype.UNSIGNED_BYTE:
        return "rgba8unorm";
      case PixelDatatype.HALF_FLOAT:
        return "rgba16float";
      case PixelDatatype.FLOAT:
        return "rgba32float";
    }
  }
  if (
    legacyChannelCounts[pixelFormat] !== undefined &&
    pixelDatatype === PixelDatatype.UNSIGNED_BYTE
  ) {
    return "rgba8unorm";
  }
  if (pixelFormat === PixelFormat.DEPTH_COMPONENT) {
    if (pixelDatatype === PixelDatatype.UNSIGNED_SHORT) {
      return "depth16unorm";
    }
    if (pixelDatatype === PixelDatatype.UNSIGNED_INT) {
      return "depth32float";
    }
  }
  if (
    pixelFormat === PixelFormat.DEPTH_STENCIL &&
    pixelDatatype === PixelDatatype.UNSIGNED_INT_24_8
  ) {
    return "depth24plus-stencil8";
  }
  throw new DeveloperError(
    "Pixel format and datatype do not have a WebGPU mapping.",
  );
}

export const bytesPerPixel = {
  r8unorm: 1,
  rg8unorm: 2,
  r16float: 2,
  rg16float: 4,
  r32float: 4,
  rg32float: 8,
  rgba8unorm: 4,
  bgra8unorm: 4,
  rgba16float: 8,
  rgba32float: 16,
  r8uint: 1,
  rg8uint: 2,
  rgba8uint: 4,
  r16uint: 2,
  rg16uint: 4,
  rgba16uint: 8,
  r32uint: 4,
  rg32uint: 8,
  rgba32uint: 16,
  rgba32sint: 16,
};

/**
 * A WebGPU texture and its default view.
 * @private
 */
class Texture {
  constructor(options = {}) {
    const { context, source } = options;
    if (context?.device === undefined) {
      throw new DeveloperError(
        "A WebGPU context is required to create a texture.",
      );
    }
    this._device = context.device;
    this._id = options.id ?? createGuid();
    this.width =
      options.width ??
      source?.videoWidth ??
      source?.naturalWidth ??
      source?.width;
    this.height =
      options.height ??
      source?.videoHeight ??
      source?.naturalHeight ??
      source?.height;
    this.dimensions = new Cartesian2(this.width, this.height);
    this.pixelFormat = options.pixelFormat ?? PixelFormat.RGBA;
    this.pixelDatatype = options.pixelDatatype ?? PixelDatatype.UNSIGNED_BYTE;
    this.format =
      options.format ?? getTextureFormat(this.pixelFormat, this.pixelDatatype);
    this.sampleCount = options.sampleCount ?? 1;
    this.sampler = options.sampler ?? Sampler.DEFAULT;
    this.flipY = options.flipY ?? true;
    this.preMultiplyAlpha = options.preMultiplyAlpha ?? false;
    if (
      !Number.isSafeInteger(this.width) ||
      this.width <= 0 ||
      !Number.isSafeInteger(this.height) ||
      this.height <= 0
    ) {
      throw new DeveloperError("Texture dimensions must be positive integers.");
    }

    const maxDimension = this._device.limits.maxTextureDimension2D;
    if (this.width > maxDimension || this.height > maxDimension) {
      throw new DeveloperError(
        "Texture dimensions exceed the WebGPU device limit.",
      );
    }

    if (source !== undefined && this.format.startsWith("depth")) {
      throw new DeveloperError(
        "Depth textures cannot be created with an upload source.",
      );
    }

    this._compressed = compressedFormats[this.pixelFormat];
    let usage;
    if (this._compressed !== undefined) {
      if (source?.arrayBufferView === undefined) {
        throw new DeveloperError(
          "Compressed textures require an array buffer source.",
        );
      }
      const [, feature] = this._compressed;
      if (!this._device.features.has(feature)) {
        throw new DeveloperError(
          "The WebGPU device does not support this compressed texture format.",
        );
      }
      if (
        this.width % 4 !== 0 ||
        this.height % 4 !== 0 ||
        this.sampleCount !== 1
      ) {
        throw new DeveloperError(
          "Compressed textures require whole 4×4 blocks and a single sample.",
        );
      }
      usage =
        options.usage ??
        GPUTextureUsage.TEXTURE_BINDING |
          GPUTextureUsage.COPY_DST |
          GPUTextureUsage.COPY_SRC;
    } else {
      usage =
        options.usage ??
        GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT;
      if (this.sampleCount === 1 && !this.format.startsWith("depth")) {
        usage |= GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
      }
    }
    this._context = context;
    this.layers = options.layers ?? 1;
    this._generatedMipLevelCount =
      options.mipLevelCount ??
      (this._compressed === undefined &&
      this.sampleCount === 1 &&
      bytesPerPixel[this.format] !== undefined &&
      !this.format.endsWith("uint") &&
      !this.format.endsWith("sint")
        ? Math.floor(Math.log2(Math.max(this.width, this.height))) + 1
        : 1);
    this._textureDescriptor = {
      size: [this.width, this.height, this.layers],
      format: this.format,
      sampleCount: this.sampleCount,
      usage,
    };
    this._viewDescriptor = { dimension: options.viewDimension };
    if (this.format.startsWith("depth") && this.format.includes("stencil")) {
      this._viewDescriptor.aspect = "depth-only";
    }
    this._allocateTexture(
      options.mipLevelCount ?? 1 + (source?.mipLevels?.length ?? 0),
    );

    if (source !== undefined) {
      try {
        this.copyFrom({ source });
        for (const [index, arrayBufferView] of (
          source.mipLevels ?? []
        ).entries()) {
          this.copyFrom({ source: { arrayBufferView }, mipLevel: index + 1 });
        }
      } catch (error) {
        this.gpuTexture.destroy();
        this.gpuTexture = undefined;
        throw error;
      }
    }
  }

  static create(options) {
    return new Texture(options);
  }

  static fromFramebuffer(options = {}) {
    const { context } = options;
    if (context === undefined) {
      throw new DeveloperError(
        "A WebGPU context is required to copy the framebuffer.",
      );
    }
    const {
      framebuffer,
      framebufferXOffset = 0,
      framebufferYOffset = 0,
      pixelFormat = PixelFormat.RGB,
      width = framebuffer?.width ?? context.drawingBufferWidth,
      height = framebuffer?.height ?? context.drawingBufferHeight,
    } = options;
    if (pixelFormat !== PixelFormat.RGB && pixelFormat !== PixelFormat.RGBA) {
      throw new DeveloperError(
        "Framebuffer copy requires an RGB or RGBA texture.",
      );
    }
    const texture = new Texture({ context, width, height, pixelFormat });
    try {
      texture.copyFromFramebuffer(
        0,
        0,
        framebufferXOffset,
        framebufferYOffset,
        width,
        height,
        framebuffer,
      );
      return texture;
    } catch (error) {
      texture.destroy();
      throw error;
    }
  }

  get id() {
    return this._id;
  }

  static getSampleType(view) {
    return sampleTypes.get(view);
  }

  static getAttachmentRevision(device) {
    return attachmentRevisions.get(device) ?? 0;
  }

  _allocateTexture(mipLevelCount) {
    this.mipLevelCount = mipLevelCount;
    this.gpuTexture = this._device.createTexture({
      ...this._textureDescriptor,
      mipLevelCount,
    });
    this.view = this.gpuTexture.createView(this._viewDescriptor);
    if (
      /^(r|rg|rgba)32float$/.test(this.format) &&
      !this._device.features.has("float32-filterable")
    ) {
      sampleTypes.set(this.view, "unfilterable-float");
    }
    this.attachmentView =
      this.layers === 1 && this._compressed === undefined
        ? this.gpuTexture.createView({ mipLevelCount: 1 })
        : undefined;
  }

  _expandMipLevels(mipLevelCount) {
    if (this.mipLevelCount >= mipLevelCount) {
      return;
    }
    const context = this._context;
    const baseTexture = this.gpuTexture;
    this._allocateTexture(mipLevelCount);
    context.copyTexture(
      { texture: baseTexture },
      { texture: this.gpuTexture },
      [this.width, this.height, this.layers],
    );
    attachmentRevisions.set(
      this._device,
      Texture.getAttachmentRevision(this._device) + 1,
    );
    context.destroyAfterFrame(baseTexture);
  }

  get sizeInBytes() {
    const pixelSize =
      bytesPerPixel[this.format] ?? (this.format === "depth16unorm" ? 2 : 4);
    let total = 0;
    for (let level = 0; level < this.mipLevelCount; level++) {
      const width = Math.max(1, this.width >> level);
      const height = Math.max(1, this.height >> level);
      const levelSize =
        this._compressed === undefined
          ? width * height * pixelSize
          : PixelFormat.compressedTextureSizeInBytes(
              this.pixelFormat,
              width,
              height,
            );
      total += levelSize * this.layers * this.sampleCount;
    }
    return total;
  }

  get gpuSampler() {
    const formatRequiresFeature = /^(r|rg|rgba)32float$/.test(this.format);
    const sampler =
      formatRequiresFeature && !this._device.features.has("float32-filterable")
        ? Sampler.NEAREST
        : this.sampler;
    return sampler.getGpuSampler(this._device);
  }

  copyFrom({ source, xOffset = 0, yOffset = 0, layer = 0, mipLevel = 0 } = {}) {
    if (source === undefined || source === null) {
      throw new DeveloperError("A texture upload source is required.");
    }
    if (this.format.startsWith("depth")) {
      throw new DeveloperError("Depth textures cannot be written by copyFrom.");
    }
    const mipWidth = Math.max(1, this.width >> mipLevel);
    const mipHeight = Math.max(1, this.height >> mipLevel);
    const width =
      source.videoWidth ??
      source.naturalWidth ??
      source.width ??
      (source.arrayBufferView === undefined ? undefined : mipWidth);
    const height =
      source.videoHeight ??
      source.naturalHeight ??
      source.height ??
      (source.arrayBufferView === undefined ? undefined : mipHeight);
    if (
      ![xOffset, yOffset, width, height, layer, mipLevel].every(
        Number.isSafeInteger,
      ) ||
      xOffset < 0 ||
      yOffset < 0 ||
      width < 1 ||
      height < 1 ||
      xOffset + width > mipWidth ||
      yOffset + height > mipHeight ||
      layer < 0 ||
      layer >= this.layers ||
      mipLevel < 0 ||
      mipLevel >= this.mipLevelCount
    ) {
      throw new DeveloperError(
        "Texture upload is outside the target subresource.",
      );
    }
    const destination = {
      texture: this.gpuTexture,
      origin: [xOffset, mipHeight - yOffset - height, layer],
      mipLevel,
    };
    if (this._compressed !== undefined) {
      const blockSize = this._compressed[2];
      const blocksWide = Math.ceil(width / 4);
      const blocksHigh = Math.ceil(height / 4);
      const bytesPerRow = blocksWide * blockSize;
      if (
        xOffset !== 0 ||
        yOffset !== 0 ||
        width !== mipWidth ||
        height !== mipHeight ||
        source.arrayBufferView?.byteLength !== bytesPerRow * blocksHigh
      ) {
        throw new DeveloperError(
          "Compressed texture uploads must cover a complete mip level.",
        );
      }
      this._device.queue.writeTexture(
        destination,
        source.arrayBufferView,
        { bytesPerRow },
        [blocksWide * 4, blocksHigh * 4],
      );
      return;
    }
    if (source.arrayBufferView === undefined) {
      this._device.queue.copyExternalImageToTexture(
        { source, flipY: !this.flipY },
        { ...destination, premultipliedAlpha: this.preMultiplyAlpha },
        [width, height],
      );
      return;
    }

    const expandRgb =
      this.pixelFormat === PixelFormat.RGB ||
      this.pixelFormat === PixelFormat.RGB_INTEGER;
    const legacyChannels = legacyChannelCounts[this.pixelFormat];
    const components = legacyChannels ?? (expandRgb ? 3 : 4);
    const stride = (width * bytesPerPixel[this.format] * components) / 4;
    if (
      !stride ||
      width <= 0 ||
      height <= 0 ||
      source.arrayBufferView.byteLength < stride * height
    ) {
      throw new DeveloperError(
        "Texture source does not contain enough data for its dimensions and format.",
      );
    }
    let bytes = new Uint8Array(
      source.arrayBufferView.buffer,
      source.arrayBufferView.byteOffset,
      stride * height,
    );
    if (!this.flipY) {
      const flipped = new Uint8Array(bytes.length);
      for (let row = 0; row < height; row++) {
        flipped.set(
          bytes.subarray(row * stride, (row + 1) * stride),
          (height - row - 1) * stride,
        );
      }
      bytes = flipped;
    }
    if (expandRgb) {
      const alpha =
        this.pixelDatatype === PixelDatatype.FLOAT
          ? [0, 0, 128, 63]
          : this.pixelDatatype === PixelDatatype.HALF_FLOAT
            ? [0, 60]
            : this.pixelFormat === PixelFormat.RGB_INTEGER
              ? [1, 0, 0, 0].slice(0, bytesPerPixel[this.format] / 4)
              : [255];
      const count = width * height;
      const rgba = new Uint8Array(count * alpha.length * 4);
      for (let i = 0; i < count; i++) {
        const offset = i * alpha.length;
        rgba.set(
          bytes.subarray(offset * 3, (offset + alpha.length) * 3),
          offset * 4,
        );
        rgba.set(alpha, offset * 4 + alpha.length * 3);
      }
      bytes = rgba;
    }
    if (legacyChannels !== undefined) {
      const count = width * height;
      const rgba = new Uint8Array(count * 4);
      const alphaOnly = this.pixelFormat === PixelFormat.ALPHA;
      for (let i = 0; i < count; i++) {
        const value = bytes[i * legacyChannels];
        const luminance = alphaOnly ? 0 : value;
        const alpha = alphaOnly
          ? value
          : legacyChannels === 2
            ? bytes[i * 2 + 1]
            : 255;
        const offset = i * 4;
        rgba[offset] = luminance;
        rgba[offset + 1] = luminance;
        rgba[offset + 2] = luminance;
        rgba[offset + 3] = alpha;
      }
      bytes = rgba;
    }
    this._device.queue.writeTexture(
      destination,
      bytes,
      {
        bytesPerRow: width * bytesPerPixel[this.format],
      },
      [width, height],
    );
  }

  copyFromFramebuffer(
    xOffset,
    yOffset,
    framebufferXOffset,
    framebufferYOffset,
    width,
    height,
    framebuffer,
  ) {
    this._context.copyFramebufferToTexture(
      this,
      xOffset,
      yOffset,
      framebufferXOffset,
      framebufferYOffset,
      width,
      height,
      framebuffer,
    );
  }

  generateMipmap(hint = MipmapHint.DONT_CARE) {
    if (!MipmapHint.validate(hint)) {
      throw new DeveloperError("An invalid mipmap hint was provided.");
    }
    if (this.format.startsWith("depth")) {
      throw new DeveloperError("Depth textures cannot generate mipmaps.");
    }
    if (this._compressed !== undefined) {
      throw new DeveloperError(
        "Compressed textures require supplied mip levels.",
      );
    }
    this._expandMipLevels(this._generatedMipLevelCount);
    this._context.generateMipmaps(this);
  }

  isDestroyed() {
    return this._destroyed === true;
  }

  destroy() {
    if (this._destroyed) {
      throw new DeveloperError("This texture was destroyed.");
    }
    this._destroyed = true;
    this._context.destroyAfterFrame(this.gpuTexture);
    this.gpuTexture = undefined;
  }
}

Texture.defaultColor = Color.WHITE;
export default Texture;
