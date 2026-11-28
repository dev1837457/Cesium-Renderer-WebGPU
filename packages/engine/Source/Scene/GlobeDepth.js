import {
  BoundingRectangle,
  Color,
  PixelDatatype,
  PixelFormat,
  defined,
  destroyObject,
} from "@cesium/core";
import ClearCommand from "../Renderer/ClearCommand.js";
import FramebufferManager from "../Renderer/FramebufferManager.js";
import RenderState from "../Renderer/RenderState.js";
import PassThrough from "../Shaders/WebGPU/PassThrough.js";
import nearestMultisampleDepth from "../Shaders/WebGPU/NearestMultisampleDepth.js";
import packDepth from "../Shaders/WebGPU/PackDepth.js";
import PassThroughDepth from "../Shaders/WebGPU/PassThroughDepth.js";
import StencilConstants from "./StencilConstants.js";

const updateTileDepthSource = /* wgsl */ `
${packDepth}
${PassThroughDepth}
@group(0) @binding(1) var tileStencil: texture_2d<u32>;

@fragment fn updateTileDepth(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let texel = vec2i(position.xy);
  if ((textureLoad(tileStencil, texel, 0).r & ${StencilConstants.CESIUM_3D_TILE_MASK}u) == 0u) {
    discard;
  }
  return packDepth(textureLoad(depthTexture, texel, 0));
}
`;

const packMultisampleDepth = /* wgsl */ `
${nearestMultisampleDepth}
${packDepth}
@group(0) @binding(0) var depthTexture: texture_depth_multisampled_2d;

@fragment fn main(@builtin(position) position: vec4f) -> @location(0) vec4f {
  return packDepth(nearestMultisampleDepth(depthTexture, vec2i(position.xy)));
}
`;

/**
 * @alias GlobeDepth
 * @constructor
 *
 * @private
 */
function GlobeDepth() {
  this._picking = false;
  this._snapping = false;
  this._numSamples = 1;

  this._pickColorFramebuffer = new FramebufferManager({
    depthStencil: true,
    supportsDepthTexture: true,
  });
  // Float twin of the pick color framebuffer, used during a snapping pass
  // (see Scene#snap). RGBA32F so each pixel can carry the snap payload
  // (uint32 pick ID, isEdge flag, eye-space depth). GPU resources are only
  // allocated on first use (FramebufferManager allocates lazily in update).
  this._snapColorFramebuffer = new FramebufferManager({
    depthStencil: true,
    supportsDepthTexture: true,
    pixelDatatype: PixelDatatype.FLOAT,
    pixelFormat: PixelFormat.RGBA,
  });
  this._outputFramebuffer = new FramebufferManager({
    depthStencil: true,
    supportsDepthTexture: true,
  });
  this._copyDepthFramebuffer = new FramebufferManager();
  // Picking must leave the previous rendered frame's globe depth available.
  this._pickCopyDepthFramebuffer = new FramebufferManager();

  this._clearGlobeColorCommand = undefined;
  this._copyColorCommand = undefined;
  this._copyDepthCommand = undefined;
  this._copyMultisampleDepthCommand = undefined;
  this._updateDepthCommand = undefined;
  this._updateDepthSource = undefined;
  this._updateStencilSource = undefined;

  this._viewport = new BoundingRectangle();
  this._rs = undefined;

  this._useScissorTest = false;
  this._scissorRectangle = undefined;

  this._useHdr = undefined;
  this._clearGlobeDepth = undefined;
}

Object.defineProperties(GlobeDepth.prototype, {
  pickColorFramebuffer: {
    get: function () {
      return this._pickColorFramebuffer;
    },
  },
  colorFramebufferManager: {
    get: function () {
      if (this._snapping) {
        return this._snapColorFramebuffer;
      }
      return this._picking
        ? this._pickColorFramebuffer
        : this._outputFramebuffer;
    },
  },
  _activeCopyDepthFramebuffer: {
    get: function () {
      return this._picking || this._snapping
        ? this._pickCopyDepthFramebuffer
        : this._copyDepthFramebuffer;
    },
  },
  framebuffer: {
    get: function () {
      return this.colorFramebufferManager.framebuffer;
    },
  },
  depthStencilTexture: {
    get: function () {
      return this.colorFramebufferManager.getDepthStencilTexture();
    },
  },
  multisampleDepthStencil: {
    get: function () {
      if (!this._picking && !this._snapping && this._numSamples > 1) {
        return this._outputFramebuffer.getDepthStencilRenderbuffer();
      }
      return undefined;
    },
  },
  picking: {
    get: function () {
      return this._picking;
    },
    set: function (value) {
      this._picking = value;
    },
  },
  snapping: {
    get: function () {
      return this._snapping;
    },
    set: function (value) {
      this._snapping = value;
    },
  },
});

function updateCopyCommands(globeDepth, context, width, height, passState) {
  const viewport = globeDepth._viewport;
  viewport.width = width;
  viewport.height = height;

  const useScissorTest = !BoundingRectangle.equals(
    viewport,
    passState.viewport,
  );
  let updateScissor = useScissorTest !== globeDepth._useScissorTest;
  globeDepth._useScissorTest = useScissorTest;

  if (
    !BoundingRectangle.equals(globeDepth._scissorRectangle, passState.viewport)
  ) {
    globeDepth._scissorRectangle = BoundingRectangle.clone(
      passState.viewport,
      globeDepth._scissorRectangle,
    );
    updateScissor = true;
  }

  if (
    !defined(globeDepth._rs) ||
    !BoundingRectangle.equals(viewport, globeDepth._rs.viewport) ||
    updateScissor
  ) {
    globeDepth._rs = RenderState.fromCache({
      viewport: viewport,
      scissorTest: {
        enabled: globeDepth._useScissorTest,
        rectangle: globeDepth._scissorRectangle,
      },
    });
  }

  if (!defined(globeDepth._copyDepthCommand)) {
    globeDepth._copyDepthCommand = context.createViewportQuadCommand(
      `${packDepth}\n${PassThroughDepth}`,
      {
        textureBindings: ["u_depthTexture"],
        uniformMap: {
          u_depthTexture: function () {
            return globeDepth.colorFramebufferManager.getDepthStencilTexture();
          },
        },
        owner: globeDepth,
      },
    );
  }

  globeDepth._copyDepthCommand.framebuffer =
    globeDepth._activeCopyDepthFramebuffer.framebuffer;
  globeDepth._copyDepthCommand.renderState = globeDepth._rs;

  if (!defined(globeDepth._copyColorCommand)) {
    globeDepth._copyColorCommand = context.createViewportQuadCommand(
      PassThrough,
      {
        textureBindings: ["colorTexture"],
        uniformMap: {
          colorTexture: function () {
            return globeDepth.colorFramebufferManager.getColorTexture();
          },
        },
        owner: globeDepth,
      },
    );
  }

  globeDepth._copyColorCommand.renderState = globeDepth._rs;

  if (!defined(globeDepth._clearGlobeColorCommand)) {
    globeDepth._clearGlobeColorCommand = new ClearCommand({
      color: new Color(0.0, 0.0, 0.0, 0.0),
      stencil: 0.0,
      owner: globeDepth,
    });
  }

  globeDepth._clearGlobeColorCommand.framebuffer = globeDepth.framebuffer;
}

/**
 * Update framebuffers and render state.
 *
 * @param {Context} context The context used for rendering.
 * @param {PassState} passState Rendering state for subsequent render passes.
 * @param {BoundingRectangle} viewport The viewport for the rendering.
 * @param {number} numSamples The number of samples for multi-sample anti-aliasing (MSAA).
 * @param {boolean} hdr <code>true</code> if the color output needs to be floating point for HDR rendering.
 * @param {boolean} clearGlobeDepth <code>true</code> if the depth buffer should be cleared before rendering 3D Tiles and opaque entities.
 *
 * @private
 */
GlobeDepth.prototype.update = function (
  context,
  passState,
  viewport,
  numSamples,
  hdr,
  clearGlobeDepth,
) {
  const { width, height } = viewport;

  const pixelDatatype = hdr
    ? context.colorBufferHalfFloat
      ? PixelDatatype.HALF_FLOAT
      : PixelDatatype.FLOAT
    : PixelDatatype.UNSIGNED_BYTE;
  this._numSamples = numSamples;
  if (this.snapping) {
    this._snapColorFramebuffer.update(context, width, height);
  } else if (this.picking) {
    this._pickColorFramebuffer.update(context, width, height);
  } else {
    this._outputFramebuffer.update(
      context,
      width,
      height,
      numSamples,
      pixelDatatype,
    );
  }
  this._activeCopyDepthFramebuffer.update(context, width, height);
  updateCopyCommands(this, context, width, height, passState);
  context.uniformState.globeDepthTexture = undefined;

  this._clearGlobeDepth = clearGlobeDepth;
};

/**
 * If using MSAA, resolve depth and the stencil bit used to update 3D Tiles depth.
 *
 * @param {Context} context
 * @param {boolean} blitStencil <code>true</code> if the stencil has been set.
 *
 * @private
 */
GlobeDepth.prototype.prepareColorTextures = function (context, blitStencil) {
  if (!this.picking && this._numSamples > 1) {
    this._outputFramebuffer.prepareTextures(
      context,
      blitStencil,
      StencilConstants.CESIUM_3D_TILE_MASK,
    );
  }
};

GlobeDepth.prototype.executeCopyDepth = function (
  context,
  passState,
  needsResolvedDepth,
) {
  let command = this._copyDepthCommand;
  if (needsResolvedDepth) {
    this.prepareColorTextures(context);
  } else if (!this.picking && !this.snapping && this._numSamples > 1) {
    // The packed globe depth only needs the nearest sample. Read it directly
    // rather than resolving an intermediate single-sample depth attachment.
    this._copyMultisampleDepthCommand ??= context.createViewportQuadCommand(
      packMultisampleDepth,
      {
        textureBindings: ["depthTexture"],
        uniformMap: {
          depthTexture: () => ({
            view: this._outputFramebuffer.getDepthStencilRenderbuffer()
              .sampleView,
          }),
        },
        owner: this,
      },
    );
    command = this._copyMultisampleDepthCommand;
    command.framebuffer = this._activeCopyDepthFramebuffer.framebuffer;
    command.renderState = this._rs;
  }
  command.execute(context, passState);
  context.uniformState.globeDepthTexture =
    this._activeCopyDepthFramebuffer.getColorTexture();
};

/**
 * Update the existing depth texture using a stencil.
 *
 * @param {Context} context The context used for rendering.
 * @param {PassState} passState Render state for subsequent rendering passes.
 * @param {Texture} [depthTexture] The depth texture to copy.
 */
GlobeDepth.prototype.executeUpdateDepth = function (
  context,
  passState,
  depthTexture,
) {
  const depthTextureToCopy = defined(depthTexture)
    ? depthTexture
    : passState.framebuffer.depthStencilTexture;
  if (
    !this._clearGlobeDepth &&
    depthTextureToCopy === this.colorFramebufferManager.getDepthStencilTexture()
  ) {
    // Fast path - the depth texture can be copied normally.
    if (defined(this._copyDepthCommand)) {
      this._copyDepthCommand.execute(context, passState);
    }
    return;
  }
  // Read depth and stencil as textures while writing only packed color.
  // This preserves globe depth outside 3D Tiles without an intermediate copy.
  if (!defined(this._updateDepthCommand)) {
    this._updateDepthCommand = context.createViewportQuadCommand(
      updateTileDepthSource,
      {
        fragmentShaderEntryPoint: "updateTileDepth",
        textureBindings: ["depth", "stencil"],
        uniformMap: {
          depth: () => this._updateDepthSource,
          stencil: () => this._updateStencilSource,
        },
        owner: this,
      },
    );
  }
  if (this._updateDepthSource !== depthTextureToCopy) {
    this._updateDepthSource = depthTextureToCopy;
    this._updateStencilSource = {
      view: depthTextureToCopy.gpuTexture.createView({
        aspect: "stencil-only",
      }),
    };
  }
  const command = this._updateDepthCommand;
  command.framebuffer = this._activeCopyDepthFramebuffer.framebuffer;
  command.renderState = this._rs;
  command.execute(context, passState);
};

GlobeDepth.prototype.executeCopyColor = function (context, passState) {
  if (defined(this._copyColorCommand)) {
    this._copyColorCommand.execute(context, passState);
  }
};

GlobeDepth.prototype.clear = function (context, passState, clearColor) {
  const clear = this._clearGlobeColorCommand;
  if (defined(clear)) {
    Color.clone(clearColor, clear.color);
    this.colorFramebufferManager.clear(context, clear, passState);
  }
};

GlobeDepth.prototype.isDestroyed = function () {
  return false;
};

GlobeDepth.prototype.destroy = function () {
  this._pickColorFramebuffer.destroy();
  this._snapColorFramebuffer.destroy();
  this._outputFramebuffer.destroy();
  this._copyDepthFramebuffer.destroy();
  this._pickCopyDepthFramebuffer.destroy();
  this._copyMultisampleDepthCommand?.shaderProgram.destroy();

  if (defined(this._copyColorCommand)) {
    this._copyColorCommand.shaderProgram =
      this._copyColorCommand.shaderProgram.destroy();
  }

  if (defined(this._copyDepthCommand)) {
    this._copyDepthCommand.shaderProgram =
      this._copyDepthCommand.shaderProgram.destroy();
  }

  if (defined(this._updateDepthCommand)) {
    this._updateDepthCommand.shaderProgram =
      this._updateDepthCommand.shaderProgram.destroy();
  }

  return destroyObject(this);
};
export default GlobeDepth;
