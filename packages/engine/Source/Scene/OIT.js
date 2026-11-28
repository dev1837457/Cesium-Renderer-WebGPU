import { Color, PixelDatatype, destroyObject } from "@cesium/core";
import ClearCommand from "../Renderer/ClearCommand.js";
import DrawCommand from "../Renderer/DrawCommand.js";
import Framebuffer from "../Renderer/Framebuffer.js";
import RenderState from "../Renderer/RenderState.js";
import Texture from "../Renderer/Texture.js";
import adjustTranslucency from "../Shaders/WebGPU/AdjustTranslucency.js";
import compositeTranslucency from "../Shaders/WebGPU/CompositeTranslucency.js";
import BlendEquation from "./BlendEquation.js";
import BlendFunction from "./BlendFunction.js";

const accumulationClearColor = new Color(0, 0, 0, 1);
const accumulationBlend = {
  enabled: true,
  equationRgb: BlendEquation.ADD,
  equationAlpha: BlendEquation.ADD,
  functionSourceRgb: BlendFunction.ONE,
  functionDestinationRgb: BlendFunction.ONE,
  functionSourceAlpha: BlendFunction.ZERO,
  functionDestinationAlpha: BlendFunction.ONE_MINUS_SOURCE_ALPHA,
};

/**
 * Weighted blended order-independent translucency.
 * @private
 */
function OIT(context) {
  this._supported = context.device.limits.maxColorAttachments >= 2;
  this._renderStates = new Map();
  this._clearCommand = new ClearCommand({ color: accumulationClearColor });
}

function destroyAttachments(oit) {
  oit._translucentFramebuffer?.destroy();
  oit._adjustFramebuffer?.destroy();
  oit._accumulationTexture?.destroy();
  oit._weightTexture?.destroy();
}

OIT.prototype.update = function (context, passState, opaque) {
  if (!this._supported) {
    return;
  }

  this._opaqueTexture = opaque.getColorTexture(0);
  const depth = opaque.getDepthStencilTexture();
  if (depth !== this._depthTexture) {
    destroyAttachments(this);
    this._depthTexture = depth;
    const { width, height } = depth;
    const options = {
      context,
      width,
      height,
      pixelDatatype: PixelDatatype.HALF_FLOAT,
      mipLevelCount: 1,
    };
    this._accumulationTexture = new Texture(options);
    this._weightTexture = new Texture(options);
    const colorTextures = [this._accumulationTexture, this._weightTexture];
    this._translucentFramebuffer = new Framebuffer({
      colorTextures,
      depthStencilTexture: depth,
      destroyAttachments: false,
    });
    this._adjustFramebuffer = new Framebuffer({
      colorTextures,
      destroyAttachments: false,
    });
    this._clearCommand.framebuffer = this._adjustFramebuffer;
  }

  this._adjustCommand ??= context.createViewportQuadCommand(
    adjustTranslucency,
    {
      textureBindings: ["depthTexture"],
      uniformMap: { depthTexture: () => this._depthTexture },
    },
  );
  this._compositeCommand ??= context.createViewportQuadCommand(
    compositeTranslucency,
    {
      textureBindings: [
        "opaqueTexture",
        "accumulationTexture",
        "weightTexture",
      ],
      uniformMap: {
        opaqueTexture: () => this._opaqueTexture,
        accumulationTexture: () => this._accumulationTexture,
        weightTexture: () => this._weightTexture,
      },
    },
  );
};

OIT.prototype.createDerivedCommands = function (command, context, result) {
  const shader = command.shaderProgram.getOitProgram();
  if (shader === undefined) {
    return undefined;
  }

  result ??= {};
  const translucent = DrawCommand.shallowClone(
    command,
    result.translucentCommand,
  );
  translucent.shaderProgram = shader;
  let state = this._renderStates.get(command.renderState.id);
  if (state === undefined) {
    const options = RenderState.getState(command.renderState);
    options.depthMask = false;
    options.blending = accumulationBlend;
    state = RenderState.fromCache(options);
    this._renderStates.set(command.renderState.id, state);
  }
  translucent.renderState = state;
  result.translucentCommand = translucent;
  return result;
};

OIT.prototype.executeCommands = function (
  scene,
  executeCommand,
  passState,
  commands,
  invertClassification,
) {
  const { context, frameState } = scene;
  const framebuffer = passState.framebuffer;
  try {
    passState.framebuffer = this._adjustFramebuffer;
    this._adjustCommand.execute(context, passState);
    passState.framebuffer = this._translucentFramebuffer;
    const inverted =
      invertClassification?.unclassifiedCommand.derivedCommands.oit;
    if (inverted !== undefined) {
      executeCommand(
        inverted.translucentCommand,
        scene,
        passState,
        framebuffer,
      );
    }
    for (const command of commands) {
      let base = frameState.useLogDepth
        ? (command.derivedCommands.logDepth?.command ?? command)
        : command;
      if (frameState.highDynamicRange) {
        base = base.derivedCommands.hdr?.command ?? base;
      }
      const oit = base.derivedCommands.oit;
      const translucent =
        (frameState.shadowState.lightShadowsEnabled
          ? oit?.shadows?.translucentCommand
          : undefined) ?? oit?.translucentCommand;
      if (translucent === undefined) {
        passState.framebuffer = framebuffer;
        executeCommand(base, scene, passState);
        passState.framebuffer = this._translucentFramebuffer;
        continue;
      }
      translucent.debugOverlappingFrustums = command.debugOverlappingFrustums;
      executeCommand(translucent, scene, passState, framebuffer);
    }
  } finally {
    passState.framebuffer = framebuffer;
  }
};

OIT.prototype.execute = function (context, passState) {
  this._compositeCommand.execute(context, passState);
};

OIT.prototype.clear = function (context, passState) {
  this._clearCommand.execute(context, passState);
};

OIT.prototype.isSupported = function () {
  return this._supported;
};

OIT.prototype.isDestroyed = function () {
  return false;
};

OIT.prototype.destroy = function () {
  destroyAttachments(this);
  this._adjustCommand?.shaderProgram.destroy();
  this._compositeCommand?.shaderProgram.destroy();
  return destroyObject(this);
};

export default OIT;
