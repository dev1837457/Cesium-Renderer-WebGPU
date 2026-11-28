import {
  OrthographicFrustum,
  OrthographicOffCenterFrustum,
  Color,
  PrimitiveType,
  defined,
  destroyObject,
} from "@cesium/core";
import ClearCommand from "../Renderer/ClearCommand.js";
import DrawCommand from "../Renderer/DrawCommand.js";
import FramebufferManager from "../Renderer/FramebufferManager.js";
import Pass from "../Renderer/Pass.js";
import RenderState from "../Renderer/RenderState.js";
import BlendingState from "../Scene/BlendingState.js";
import StencilConstants from "../Scene/StencilConstants.js";
import PointCloudEyeDomeLightingShader from "../Shaders/WebGPU/PointCloudEyeDomeLighting.js";

/**
 * Eye dome lighting. Does not support points with per-point translucency, but does allow translucent styling against the globe.
 *
 * @private
 */
function PointCloudEyeDomeLighting() {
  this._framebuffer = new FramebufferManager({
    depthStencil: true,
    supportsDepthTexture: true,
  });

  this._drawCommand = undefined;
  this._clearCommand = undefined;

  this._strength = 1.0;
  this._radius = 1.0;
}

Object.defineProperties(PointCloudEyeDomeLighting.prototype, {
  framebuffer: {
    get: function () {
      return this._framebuffer.framebuffer;
    },
  },
  colorGBuffer: {
    get: function () {
      return this._framebuffer.getColorTexture(0);
    },
  },
  depthGBuffer: {
    get: function () {
      return this._framebuffer.getDepthStencilTexture();
    },
  },
});

function createDrawCommand(processor, context) {
  const blendRenderState = RenderState.fromCache({
    blending: BlendingState.ALPHA_BLEND,
    depthMask: true,
    depthTest: { enabled: true },
    stencilTest: StencilConstants.setCesium3DTileBit(),
    stencilMask: StencilConstants.CESIUM_3D_TILE_MASK,
  });

  return context.createViewportQuadCommand(PointCloudEyeDomeLightingShader, {
    textureBindings: ["colorTexture", "depthTexture"],
    bindingKey: "pointCloudEyeDomeLighting",
    uniformMap: {
      colorTexture: () => processor.colorGBuffer,
      depthTexture: () => processor.depthGBuffer,
      parameters: () => [processor._radius, processor._strength],
    },
    uniformBinding: (uniforms, context) => {
      const state = context.uniformState;
      const frustum = state.frameState.camera.frustum;
      const [radius, strength] = uniforms.parameters();
      return new Float32Array([
        state.currentFrustum.x,
        state.currentFrustum.y,
        state.log2FarDepthFromNearPlusOne,
        state.frameState.useLogDepth ? 1 : 0,
        radius,
        strength,
        frustum instanceof OrthographicFrustum ||
        frustum instanceof OrthographicOffCenterFrustum
          ? 1
          : 0,
        0,
      ]);
    },
    renderState: blendRenderState,
    pass: Pass.CESIUM_3D_TILE,
    owner: processor,
  });
}

function createResources(processor, context) {
  const previous = processor.framebuffer;
  processor._framebuffer.update(
    context,
    context.drawingBufferWidth,
    context.drawingBufferHeight,
  );
  if (previous === processor.framebuffer) {
    return;
  }

  processor._drawCommand ??= createDrawCommand(processor, context);
  processor._clearCommand = new ClearCommand({
    framebuffer: processor.framebuffer,
    color: Color.TRANSPARENT,
    depth: 1.0,
    stencil: 0,
    renderState: RenderState.fromCache(),
    pass: Pass.CESIUM_3D_TILE,
    owner: processor,
  });
  context.executeOffscreen(processor._clearCommand);
}

PointCloudEyeDomeLighting.isSupported = function (context) {
  return context.depthTexture && context.fragmentDepth;
};

PointCloudEyeDomeLighting.prototype.update = function (
  frameState,
  commandStart,
  pointCloudShading,
  boundingVolume,
) {
  if (!PointCloudEyeDomeLighting.isSupported(frameState.context)) {
    return;
  }

  this._strength = pointCloudShading.eyeDomeLightingStrength;
  this._radius =
    pointCloudShading.eyeDomeLightingRadius * frameState.pixelRatio;

  const commandList = frameState.commandList;
  let hasPointCommands = false;
  for (let i = commandStart; i < commandList.length; i++) {
    const command = commandList[i];
    const isPointCloud =
      command.shaderProgram?.pointCloudQuads ||
      (command.primitiveType === PrimitiveType.POINTS &&
        typeof command.shaderProgram?.vertexShaderSource === "string");
    if (!isPointCloud || command.pass === Pass.TRANSLUCENT) {
      continue;
    }

    if (!hasPointCommands) {
      createResources(this, frameState.context);
      hasPointCommands = true;
    }

    const derivedCommands = command.derivedCommands;
    let derived = derivedCommands.pointCloudProcessor;
    if (
      !defined(derived) ||
      command.dirty ||
      derived.shaderProgram !== command.shaderProgram ||
      derived.framebuffer !== this.framebuffer
    ) {
      derived = DrawCommand.shallowClone(command, derived);
      derived.framebuffer = this.framebuffer;
      derived.castShadows = false;
      derived.receiveShadows = false;
      derivedCommands.pointCloudProcessor = derived;
    }
    commandList[i] = derived;
  }
  if (!hasPointCommands) {
    return;
  }

  const clearCommand = this._clearCommand;
  const blendCommand = this._drawCommand;

  blendCommand.boundingVolume = boundingVolume;

  // Blend EDL into the main FBO
  commandList.push(blendCommand);
  commandList.push(clearCommand);
};

/**
 * Returns true if this object was destroyed; otherwise, false.
 * <br /><br />
 * If this object was destroyed, it should not be used; calling any function other than
 * <code>isDestroyed</code> will result in a {@link DeveloperError} exception.
 *
 * @returns {boolean} <code>true</code> if this object was destroyed; otherwise, <code>false</code>.
 *
 * @see PointCloudEyeDomeLighting#destroy
 */
PointCloudEyeDomeLighting.prototype.isDestroyed = function () {
  return false;
};

/**
 * Destroys the WebGL resources held by this object.  Destroying an object allows for deterministic
 * release of WebGL resources, instead of relying on the garbage collector to destroy this object.
 * <br /><br />
 * Once an object is destroyed, it should not be used; calling any function other than
 * <code>isDestroyed</code> will result in a {@link DeveloperError} exception.  Therefore,
 * assign the return value (<code>undefined</code>) to the object as done in the example.
 *
 * @exception {DeveloperError} This object was destroyed, i.e., destroy() was called.
 *
 * @example
 * processor = processor && processor.destroy();
 *
 * @see PointCloudEyeDomeLighting#isDestroyed
 */
PointCloudEyeDomeLighting.prototype.destroy = function () {
  this._framebuffer.destroy();
  this._drawCommand?.shaderProgram.destroy();
  return destroyObject(this);
};
export default PointCloudEyeDomeLighting;
