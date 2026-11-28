import {
  PixelDatatype,
  PixelFormat,
  defined,
  destroyObject,
} from "@cesium/core";
import FramebufferManager from "../Renderer/FramebufferManager.js";
import RenderState from "../Renderer/RenderState.js";
import nearestMultisampleDepth from "../Shaders/WebGPU/NearestMultisampleDepth.js";
import pickDepth from "../Shaders/WebGPU/PickDepth.js";
import pickDepthCommon from "../Shaders/WebGPU/PickDepthCommon.js";
import StencilConstants from "./StencilConstants.js";

const pickDepthShader = `${pickDepthCommon}\n${pickDepth}`;
const pickDepthPixelShader = /* wgsl */ `
@group(0) @binding(0) var depthTexture: texture_depth_2d;
@group(0) @binding(1) var<uniform> pixelUv: vec4f;

@fragment fn pickDepthPixel() -> @location(0) f32 {
  let size = vec2i(textureDimensions(depthTexture));
  let texel = clamp(vec2i(pixelUv.xy * vec2f(size)), vec2i(0), size - 1);
  return textureLoad(depthTexture, texel, 0);
}
`;
const pickMultisampleDepthShader = /* wgsl */ `
${pickDepthCommon}
${nearestMultisampleDepth}
@group(0) @binding(0) var depthTexture: texture_depth_multisampled_2d;
@group(0) @binding(1) var globeDepthTexture: texture_2d<f32>;

@fragment fn main(@location(0) uv: vec2f) -> @location(0) f32 {
  let texel = texelAt(uv, textureDimensions(depthTexture));
  return selectPickDepth(uv, nearestMultisampleDepth(depthTexture, texel));
}
`;

const pickTileDepthShader = /* wgsl */ `
${pickDepthShader}
@group(0) @binding(2) var tileStencil: texture_2d<u32>;

fn selectTilePickDepth(uv: vec2f) -> f32 {
  let texel = texelAt(uv, textureDimensions(depthTexture));
  let depth = textureLoad(depthTexture, texel, 0);
  let selected = selectPickDepth(uv, depth);
  if (selected != depth && (textureLoad(tileStencil, texel, 0).r & ${StencilConstants.CESIUM_3D_TILE_MASK}u) != 0u) {
    return depth;
  }
  return selected;
}

@fragment fn pickTileDepth(@location(0) uv: vec2f) -> @location(0) f32 {
  return selectTilePickDepth(uv);
}
`;
const pickTileDepthPixelShader = /* wgsl */ `
${pickTileDepthShader}
@group(0) @binding(3) var<uniform> pixelUv: vec4f;

@fragment fn pickTileDepthPixel() -> @location(0) f32 {
  return selectTilePickDepth(pixelUv.xy);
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

  this._deferredDepth = undefined;
  this._deferredGlobeDepth = undefined;
  this._pixelFramebuffer = undefined;
  this._pixelCommands = [];
  this._textureToCopy = undefined;
  this._copyDepthCommands = [];
  this._copyDepthCommand = undefined;
}

Object.defineProperties(PickDepth.prototype, {
  hasDepth: {
    get: function () {
      return defined(this._deferredDepth) || defined(this.framebuffer);
    },
  },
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
  const multisampled = depthTexture.sampleCount > 1;
  const index = multisampled ? 2 : Number(resolveTileDepth);
  let command = pickDepth._copyDepthCommands[index];
  if (!defined(command)) {
    const shader = multisampled
      ? pickMultisampleDepthShader
      : resolveTileDepth
        ? pickTileDepthShader
        : pickDepthShader;
    command = context.createViewportQuadCommand(shader, {
      fragmentShaderEntryPoint: resolveTileDepth ? "pickTileDepth" : "main",
      renderState: RenderState.fromCache(),
      textureBindings: resolveTileDepth
        ? ["colorTexture", "globeDepthTexture", "tileStencil"]
        : ["colorTexture", "globeDepthTexture"],
      uniformMap: {
        colorTexture: () =>
          multisampled
            ? { view: pickDepth._textureToCopy.sampleView }
            : pickDepth._textureToCopy,
        globeDepthTexture: () =>
          context.uniformState.globeDepthTexture ?? context.defaultTexture,
        tileStencil: () => getStencilView(pickDepth._textureToCopy),
      },
      owner: pickDepth,
    });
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
  this._deferredDepth = undefined;
  this._deferredGlobeDepth = undefined;
  updateFramebuffers(this, context, depthTexture);
  updateCopyCommands(this, context, depthTexture, resolveTileDepth);
};

// For a single normal-render frustum these attachments stay valid until the
// next render. Resolve only the requested pixel when depth picking is used.
PickDepth.prototype.deferDepth = function (depthTexture, globeDepthTexture) {
  this._deferredDepth = depthTexture;
  this._deferredGlobeDepth = globeDepthTexture;
};

function readDeferredDepth(pickDepth, context, x, y) {
  const depth = pickDepth._deferredDepth;
  const resolveTileDepth = pickDepth._deferredGlobeDepth !== undefined;
  const variant = Number(resolveTileDepth);
  let command = pickDepth._pixelCommands[variant];
  if (pickDepth._pixelFramebuffer === undefined) {
    pickDepth._pixelFramebuffer = new FramebufferManager({
      pixelDatatype: PixelDatatype.FLOAT,
      pixelFormat: PixelFormat.RED,
    });
    pickDepth._pixelFramebuffer.update(context, 1, 1);
  }
  if (command === undefined) {
    const uv = new Float32Array(4);
    const entryPoint = resolveTileDepth
      ? "pickTileDepthPixel"
      : "pickDepthPixel";
    command = context.createViewportQuadCommand(
      resolveTileDepth ? pickTileDepthPixelShader : pickDepthPixelShader,
      {
        fragmentShaderEntryPoint: entryPoint,
        bindingKey: entryPoint,
        framebuffer: pickDepth._pixelFramebuffer.framebuffer,
        renderState: RenderState.fromCache(),
        textureBindings: resolveTileDepth
          ? ["depth", "globe", "stencil"]
          : ["depth"],
        uniformBinding: (uniforms) => uniforms.uv(),
        uniformMap: {
          depth: () => pickDepth._deferredDepth,
          globe: () => pickDepth._deferredGlobeDepth,
          stencil: () => getStencilView(pickDepth._deferredDepth),
          uv: () => uv,
        },
        owner: pickDepth,
      },
    );
    pickDepth._pixelCommands[variant] = command;
  }
  const uv = command.uniformMap.uv();
  uv[0] = (x + 0.5) / depth.width;
  // The public pick coordinates have a lower-left origin.
  uv[1] = 1 - (y + 0.5) / depth.height;

  context.beginFrame();
  try {
    command.execute(context);
    return context.readPixels({ framebuffer: command.framebuffer });
  } catch (error) {
    context.abortFrame();
    throw error;
  }
}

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
  if (this._deferredDepth !== undefined) {
    const pixels = await readDeferredDepth(this, context, x, y);
    return pixels[0];
  }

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
  this._pixelFramebuffer?.destroy();
  for (const command of this._pixelCommands) {
    command?.shaderProgram.destroy();
  }
  for (const command of this._copyDepthCommands) {
    command?.shaderProgram.destroy();
  }

  return destroyObject(this);
};
export default PickDepth;
