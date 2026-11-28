import { DeveloperError, WebGLConstants, destroyObject } from "@cesium/core";
import ClearCommand from "./ClearCommand.js";
import Framebuffer from "./Framebuffer.js";
import RenderState from "./RenderState.js";
import nearestMultisampleDepth from "../Shaders/WebGPU/NearestMultisampleDepth.js";
import resolveDepth from "../Shaders/WebGPU/ResolveMultisampleDepth.js";
import resolveStencil from "../Shaders/WebGPU/ResolveMultisampleStencil.js";

/**
 * Renders to multisampled attachments and resolves color at the end of the pass.
 * @private
 */
function MultisampleFramebuffer(options = {}) {
  const {
    colorRenderbuffers,
    colorTextures,
    depthRenderbuffer,
    depthStencilRenderbuffer,
    depthStencilTexture,
    depthTexture,
    destroyAttachments,
  } = options;
  if ((colorRenderbuffers?.length ?? 0) !== (colorTextures?.length ?? 0)) {
    throw new DeveloperError(
      "Each multisampled color attachment requires a resolve texture.",
    );
  }
  this._renderFramebuffer = new Framebuffer({
    colorRenderbuffers,
    depthRenderbuffer,
    depthStencilRenderbuffer,
    resolveTextures: colorTextures,
    destroyAttachments,
  });
  this._colorFramebuffer =
    colorTextures?.length || depthStencilTexture || depthTexture
      ? new Framebuffer({
          colorTextures,
          depthStencilTexture,
          depthTexture,
          destroyAttachments,
        })
      : undefined;
  this._resolvedDepthFramebuffer =
    depthStencilTexture !== undefined || depthTexture !== undefined
      ? new Framebuffer({
          depthStencilTexture,
          depthTexture,
          destroyAttachments: false,
        })
      : undefined;
  this._resolveCommand = undefined;
  this._stencilResolves = new Map();
}

MultisampleFramebuffer.prototype.getRenderFramebuffer = function () {
  return this._renderFramebuffer;
};

MultisampleFramebuffer.prototype.getColorFramebuffer = function () {
  return this._colorFramebuffer;
};

function createStencilResolve(context, source, framebuffer, stencilMask) {
  const depthView = source.sampleView;
  const stencilView = source.gpuTexture.createView({ aspect: "stencil-only" });
  const clear = new ClearCommand({ framebuffer, stencil: 0 });
  const commands = [];

  // WebGPU writes stencil through the render state. Each draw writes one bit
  // only on pixels where the matching bit is set in the nearest sample.
  for (let bit = 0; bit < 8; bit++) {
    const mask = 1 << bit;
    if ((stencilMask & mask) === 0) {
      continue;
    }
    const values = new Uint32Array([mask, 0, 0, 0]);
    commands.push(
      context.createViewportQuadCommand(resolveStencil, {
        framebuffer,
        textureBindings: ["depthTexture", "stencilTexture"],
        uniformMap: {
          depthTexture: () => ({ view: depthView }),
          stencilTexture: () => ({ view: stencilView }),
          stencilMask: () => values,
        },
        bindingKey: "resolveMultisampleStencil",
        uniformBinding: (uniforms) => uniforms.stencilMask(),
        renderState: RenderState.fromCache({
          depthMask: false,
          stencilMask: mask,
          stencilTest: {
            enabled: true,
            reference: mask,
            frontOperation: { zPass: WebGLConstants.REPLACE },
            backOperation: { zPass: WebGLConstants.REPLACE },
          },
        }),
      }),
    );
  }
  return { clear, commands };
}

MultisampleFramebuffer.prototype.blitFramebuffers = function (
  context,
  blitStencil = false,
  stencilMask = 0xff,
) {
  context._endPass();
  if (this._resolvedDepthFramebuffer === undefined) {
    return;
  }

  if (this._resolveCommand === undefined) {
    const attachment = this._renderFramebuffer.depthAttachment;
    const view = attachment.sampleView ?? attachment.view;
    this._resolveCommand = context.createViewportQuadCommand(
      `${nearestMultisampleDepth}\n${resolveDepth}`,
      {
        textureBindings: ["depthTexture"],
        uniformMap: { depthTexture: () => ({ view }) },
        renderState: RenderState.fromCache({
          depthMask: true,
          depthTest: { enabled: true, func: WebGLConstants.ALWAYS },
        }),
        framebuffer: this._resolvedDepthFramebuffer,
      },
    );
  }
  let stencilResolve;
  if (
    blitStencil &&
    this._resolvedDepthFramebuffer.depthStencilTexture !== undefined
  ) {
    stencilResolve = this._stencilResolves.get(stencilMask);
    if (stencilResolve === undefined) {
      stencilResolve = createStencilResolve(
        context,
        this._renderFramebuffer.depthAttachment,
        this._resolvedDepthFramebuffer,
        stencilMask,
      );
      this._stencilResolves.set(stencilMask, stencilResolve);
    }
    // Clear before the depth draw so the stencil resolve shares its pass.
    stencilResolve.clear.execute(context);
  }
  this._resolveCommand.execute(context);
  if (stencilResolve !== undefined) {
    for (const command of stencilResolve.commands) {
      command.execute(context);
    }
  }
};

MultisampleFramebuffer.prototype.isDestroyed = function () {
  return false;
};

MultisampleFramebuffer.prototype.destroy = function () {
  this._renderFramebuffer.destroy();
  this._colorFramebuffer?.destroy();
  this._resolvedDepthFramebuffer?.destroy();
  this._resolveCommand?.shaderProgram.destroy();
  for (const { commands } of this._stencilResolves.values()) {
    for (const command of commands) {
      command.shaderProgram.destroy();
    }
  }
  return destroyObject(this);
};

export default MultisampleFramebuffer;
