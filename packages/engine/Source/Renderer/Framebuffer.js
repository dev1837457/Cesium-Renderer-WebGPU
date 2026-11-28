import { DeveloperError, WebGLConstants } from "@cesium/core";
import ContextLimits from "./ContextLimits.js";

/**
 * The attachments for an offscreen pass.
 * @private
 */
class Framebuffer {
  constructor(options = {}) {
    const {
      context,
      colorTextures,
      colorRenderbuffers,
      depthTexture,
      depthRenderbuffer,
      depthStencilTexture,
      depthStencilRenderbuffer,
      stencilRenderbuffer,
      resolveTextures,
      destroyAttachments = true,
    } = options;
    if (colorTextures !== undefined && colorRenderbuffers !== undefined) {
      throw new DeveloperError(
        "Specify either color textures or color renderbuffers.",
      );
    }

    this._colorTextures = colorTextures?.slice() ?? [];
    this._colorRenderbuffers = colorRenderbuffers?.slice() ?? [];
    this.colorAttachments =
      colorTextures === undefined
        ? this._colorRenderbuffers
        : this._colorTextures;
    const maximumColorAttachments =
      context?.device.limits.maxColorAttachments ??
      ContextLimits.maximumColorAttachments;
    if (this.colorAttachments.length > maximumColorAttachments) {
      throw new DeveloperError("Too many framebuffer color attachments.");
    }
    for (const attachment of this.colorAttachments) {
      const format = attachment?.format;
      if (
        format === undefined ||
        format.startsWith("depth") ||
        format === "stencil8"
      ) {
        throw new DeveloperError("Color attachments require a color format.");
      }
    }
    this.depthTexture = depthTexture;
    this.depthRenderbuffer = depthRenderbuffer;
    this.depthStencilTexture = depthStencilTexture;
    this.depthStencilRenderbuffer = depthStencilRenderbuffer;
    this.stencilRenderbuffer = stencilRenderbuffer;
    const depthAttachments = [
      depthTexture,
      depthRenderbuffer,
      depthStencilTexture,
      depthStencilRenderbuffer,
      stencilRenderbuffer,
    ].filter((attachment) => attachment !== undefined);
    if (depthAttachments.length > 1) {
      throw new DeveloperError(
        "A framebuffer accepts one depth, stencil, or depth-stencil attachment.",
      );
    }
    const expectedFormat =
      stencilRenderbuffer !== undefined
        ? /^stencil8$/
        : depthStencilTexture !== undefined ||
            depthStencilRenderbuffer !== undefined
          ? /^depth.*stencil/
          : /^depth(?!.*stencil)/;
    this.depthAttachment = depthAttachments[0];
    if (
      this.depthAttachment !== undefined &&
      !expectedFormat.test(this.depthAttachment.format)
    ) {
      throw new DeveloperError(
        "Framebuffer attachment has the wrong depth or stencil format.",
      );
    }
    this.resolveTextures = resolveTextures?.slice() ?? [];
    this.destroyAttachments = destroyAttachments;

    const attachments = [...this.colorAttachments, ...depthAttachments];
    const first = attachments[0];
    if (
      first === undefined ||
      attachments.some(
        ({ width, height, sampleCount }) =>
          width !== first.width ||
          height !== first.height ||
          sampleCount !== first.sampleCount,
      )
    ) {
      throw new DeveloperError(
        "Framebuffer attachments must share dimensions and sample count.",
      );
    }
    for (const [index, resolve] of this.resolveTextures.entries()) {
      if (resolve === undefined) {
        continue;
      }
      const color = this.colorAttachments[index];
      if (
        color === undefined ||
        first.sampleCount === 1 ||
        resolve.sampleCount !== 1 ||
        color.width !== resolve.width ||
        color.height !== resolve.height ||
        color.format !== resolve.format
      ) {
        throw new DeveloperError(
          "A resolve target must match its multisample color attachment.",
        );
      }
    }
    this.width = first.width;
    this.height = first.height;
    this.sampleCount = first.sampleCount;
    this.hasDepthAttachment =
      this.depthAttachment?.format.startsWith("depth") ?? false;
    this.numberOfColorAttachments = this.colorAttachments.length;
  }

  get status() {
    return WebGLConstants.FRAMEBUFFER_COMPLETE;
  }

  getColorTexture(index) {
    this._checkColorIndex(index, this._colorTextures.length);
    return this._colorTextures[index];
  }

  getColorRenderbuffer(index) {
    this._checkColorIndex(index, this._colorRenderbuffers.length);
    return this._colorRenderbuffers[index];
  }

  _checkColorIndex(index, length) {
    if (!Number.isInteger(index) || index < 0 || index >= length) {
      throw new DeveloperError(
        "Framebuffer color attachment index is out of bounds.",
      );
    }
  }

  isDestroyed() {
    return this._destroyed === true;
  }

  destroy() {
    if (this.isDestroyed()) {
      throw new DeveloperError("This framebuffer has already been destroyed.");
    }
    this._destroyed = true;
    if (this.destroyAttachments) {
      const attachments = new Set([
        ...this.colorAttachments,
        this.depthAttachment,
        ...this.resolveTextures,
      ]);
      for (const attachment of attachments) {
        if (attachment?.destroy !== undefined && !attachment.isDestroyed()) {
          attachment.destroy();
        }
      }
    }
  }
}

export default Framebuffer;
