import {
  PixelDatatype,
  PixelFormat,
  defined,
  destroyObject,
} from "@cesium/core";
import FramebufferManager from "../Renderer/FramebufferManager.js";
import RenderState from "../Renderer/RenderState.js";
import pickDepthShader from "../Shaders/WebGPU/PickDepth.js";
import StencilConstants from "./StencilConstants.js";

const pickTileDepthShader = /* wgsl */ `
${pickDepthShader}
@group(0) @binding(2) var tileStencil: texture_2d<u32>;

@fragment fn pickTileDepth(@location(0) uv: vec2f) -> @location(0) f32 {
  let texel = texelAt(uv, textureDimensions(depthTexture));
  let depth = textureLoad(depthTexture, texel, 0);
  let selected = selectPickDepth(uv, depth);
  if (selected != depth && (textureLoad(tileStencil, texel, 0).r & ${StencilConstants.CESIUM_3D_TILE_MASK}u) != 0u) {
    return depth;
  }
  return selected;
}
`;
const stencilViews = new WeakMap();

function getStencilView(texture) {
  const gpuTexture = texture.gpuTexture;
  let resource = stencilViews.get(gpuTexture);
  if (resource === undefined) {
    resource = { view: gpuTexture.createView({ aspect: "stencil-only" }) };
    stencilViews.set(gpuTexture, resource);
  }
  return resource;
}

/**
 * @alias PickDepth
 * @constructor
 *
 * @private
 */
function PickDepth() {
  this._framebuffer = new FramebufferManager({
    pixelDatatype: PixelDatatype.FLOAT,
    pixelFormat: PixelFormat.RED,
  });

  this._textureToCopy = undefined;
  this._copyDepthCommands = [];
  this._copyDepthCommand = undefined;
}

Object.defineProperties(PickDepth.prototype, {
  framebuffer: {
    get: function () {
      return this._framebuffer.framebuffer;
    },
  },
});

function updateFramebuffers(pickDepth, context, depthTexture) {
  const { width, height } = depthTexture;
  pickDepth._framebuffer.update(context, width, height);
}

function updateCopyCommands(
  pickDepth,
  context,
  depthTexture,
  resolveTileDepth,
) {
  const index = Number(resolveTileDepth);
  let command = pickDepth._copyDepthCommands[index];
  if (!defined(command)) {
    command = context.createViewportQuadCommand(
      resolveTileDepth ? pickTileDepthShader : pickDepthShader,
      {
        fragmentShaderEntryPoint: resolveTileDepth ? "pickTileDepth" : "main",
        renderState: RenderState.fromCache(),
        textureBindings: resolveTileDepth
          ? ["colorTexture", "globeDepthTexture", "tileStencil"]
          : ["colorTexture", "globeDepthTexture"],
        uniformMap: {
          colorTexture: () => pickDepth._textureToCopy,
          globeDepthTexture: () =>
            context.uniformState.globeDepthTexture ?? context.defaultTexture,
          tileStencil: () => getStencilView(pickDepth._textureToCopy),
        },
        owner: pickDepth,
      },
    );
    pickDepth._copyDepthCommands[index] = command;
  }

  pickDepth._textureToCopy = depthTexture;
  command.framebuffer = pickDepth.framebuffer;
  pickDepth._copyDepthCommand = command;
}

PickDepth.prototype.update = function (
  context,
  depthTexture,
  resolveTileDepth = false,
) {
  updateFramebuffers(this, context, depthTexture);
  updateCopyCommands(this, context, depthTexture, resolveTileDepth);
};

/**
 * Read the depth from the framebuffer at the given coordinate.
 *
 * @param {Context} context
 * @param {number} x The x-coordinate at which to read the depth.
 * @param {number} y The y-coordinate at which to read the depth.
 * @returns {Promise<number|undefined>} The depth read from the framebuffer.
 *
 * @private
 */
PickDepth.prototype.getDepth = async function (context, x, y) {
  // If this function is called before the framebuffer is created, the depth is undefined.
  if (!defined(this.framebuffer)) {
    return undefined;
  }

  const pixels = await context.readPixels({
    x: x,
    y: y,
    width: 1,
    height: 1,
    framebuffer: this.framebuffer,
  });

  return pixels[0];
};

PickDepth.prototype.executeCopyDepth = function (context, passState) {
  this._copyDepthCommand.execute(context, passState);
};

PickDepth.prototype.isDestroyed = function () {
  return false;
};

PickDepth.prototype.destroy = function () {
  this._framebuffer.destroy();
  for (const command of this._copyDepthCommands) {
    command?.shaderProgram.destroy();
  }

  return destroyObject(this);
};
export default PickDepth;
