/**
 * A layer of a cube map, used for explicit uploads and framebuffer copies.
 * @private
 */
class CubeMapFace {
  constructor(cubeMap, layer) {
    this._cubeMap = cubeMap;
    this.layer = layer;
    this.view = cubeMap.gpuTexture.createView({
      dimension: "2d",
      baseArrayLayer: layer,
      arrayLayerCount: 1,
      mipLevelCount: 1,
    });
  }

  get format() {
    return this._cubeMap.format;
  }

  get sampleCount() {
    return this._cubeMap.sampleCount;
  }

  get gpuTexture() {
    return this._cubeMap.gpuTexture;
  }

  get pixelFormat() {
    return this._cubeMap.pixelFormat;
  }

  get pixelDatatype() {
    return this._cubeMap.pixelDatatype;
  }

  get width() {
    return this._cubeMap.width;
  }

  get height() {
    return this._cubeMap.height;
  }

  copyFrom(options) {
    this._cubeMap.copyFrom({ ...options, layer: this.layer });
  }

  copyFromFramebuffer(
    xOffset,
    yOffset,
    framebufferXOffset,
    framebufferYOffset,
    width,
    height,
  ) {
    const cubeMap = this._cubeMap;
    cubeMap._context.copyFramebufferToTexture(
      cubeMap,
      xOffset,
      yOffset,
      framebufferXOffset,
      framebufferYOffset,
      width,
      height,
      undefined,
      this.layer,
    );
  }

  copyMipmapFromFramebuffer(x, y, width, height, mipLevel) {
    const cubeMap = this._cubeMap;
    cubeMap._context.copyFramebufferToTexture(
      cubeMap,
      0,
      0,
      x,
      y,
      width,
      height,
      undefined,
      this.layer,
      mipLevel,
    );
  }
}

export default CubeMapFace;
