import {
  Color,
  ComponentDatatype,
  Matrix4,
  DeveloperError,
  Event,
  PrimitiveType,
  RuntimeError,
  WebGLConstants,
  createGuid,
} from "@cesium/core";
import BindGroupCache from "./BindGroupCache.js";
import CubeMap from "./CubeMap.js";
import ContextLimits from "./ContextLimits.js";
import DrawCommand from "./DrawCommand.js";
import Framebuffer from "./Framebuffer.js";
import PickId from "./PickId.js";
import PipelineCache from "./PipelineCache.js";
import RenderState from "./RenderState.js";
import ShaderCache from "./ShaderCache.js";
import ShaderProgram from "./ShaderProgram.js";
import Texture from "./Texture.js";
import TextureCache from "./TextureCache.js";
import BufferUploadPool from "./BufferUploadPool.js";
import UniformState from "./UniformState.js";
import VertexArray from "./VertexArray.js";
import clearFramebuffer from "./clearFramebuffer.js";
import generateMipmaps from "./generateMipmaps.js";
import generateVolumeMipmaps from "./generateVolumeMipmaps.js";
import expandPrimitiveIndices from "./expandPrimitiveIndices.js";
import copyFramebufferColor from "../Shaders/WebGPU/CopyFramebufferColor.js";

const viewportTriangle = `
struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
}

@vertex fn main(@builtin(vertex_index) index: u32) -> VertexOutput {
  let uv = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
  return VertexOutput(vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0), uv);
}
`;

const optionalDeviceFeatures = [
  "texture-compression-bc",
  "texture-compression-etc2",
  "texture-compression-astc",
  "float32-filterable",
];

// Texture copies use a 256-byte row pitch even for narrow pick regions.
// Keep one reusable buffer large enough for a 7x7 pointer search.
const smallReadbackBufferSize = 8 * 256;

const readbackTypes = {
  rgba8unorm: Uint8Array,
  bgra8unorm: Uint8Array,
  rgba8uint: Uint8Array,
  rgba16uint: Uint16Array,
  rgba16float: Uint16Array,
  r32float: Float32Array,
  rgba32float: Float32Array,
  rgba32uint: Uint32Array,
  rgba32sint: Int32Array,
};

const topologies = {
  [PrimitiveType.POINTS]: "point-list",
  [PrimitiveType.LINES]: "line-list",
  [PrimitiveType.LINE_STRIP]: "line-strip",
  [PrimitiveType.TRIANGLES]: "triangle-list",
  [PrimitiveType.TRIANGLE_STRIP]: "triangle-strip",
};

const compareFunctions = {
  [WebGLConstants.NEVER]: "never",
  [WebGLConstants.LESS]: "less",
  [WebGLConstants.EQUAL]: "equal",
  [WebGLConstants.LEQUAL]: "less-equal",
  [WebGLConstants.GREATER]: "greater",
  [WebGLConstants.NOTEQUAL]: "not-equal",
  [WebGLConstants.GEQUAL]: "greater-equal",
  [WebGLConstants.ALWAYS]: "always",
};

const blendOperations = {
  [WebGLConstants.FUNC_ADD]: "add",
  [WebGLConstants.FUNC_SUBTRACT]: "subtract",
  [WebGLConstants.FUNC_REVERSE_SUBTRACT]: "reverse-subtract",
  [WebGLConstants.MIN]: "min",
  [WebGLConstants.MAX]: "max",
};

const blendFactors = {
  [WebGLConstants.ZERO]: "zero",
  [WebGLConstants.ONE]: "one",
  [WebGLConstants.SRC_COLOR]: "src",
  [WebGLConstants.ONE_MINUS_SRC_COLOR]: "one-minus-src",
  [WebGLConstants.DST_COLOR]: "dst",
  [WebGLConstants.ONE_MINUS_DST_COLOR]: "one-minus-dst",
  [WebGLConstants.SRC_ALPHA]: "src-alpha",
  [WebGLConstants.ONE_MINUS_SRC_ALPHA]: "one-minus-src-alpha",
  [WebGLConstants.DST_ALPHA]: "dst-alpha",
  [WebGLConstants.ONE_MINUS_DST_ALPHA]: "one-minus-dst-alpha",
  [WebGLConstants.CONSTANT_COLOR]: "constant",
  [WebGLConstants.ONE_MINUS_CONSTANT_COLOR]: "one-minus-constant",
  [WebGLConstants.CONSTANT_ALPHA]: "constant",
  [WebGLConstants.ONE_MINUS_CONSTANT_ALPHA]: "one-minus-constant",
  [WebGLConstants.SRC_ALPHA_SATURATE]: "src-alpha-saturated",
};

const stencilOperations = {
  [WebGLConstants.ZERO]: "zero",
  [WebGLConstants.KEEP]: "keep",
  [WebGLConstants.REPLACE]: "replace",
  [WebGLConstants.INCR]: "increment-clamp",
  [WebGLConstants.DECR]: "decrement-clamp",
  [WebGLConstants.INVERT]: "invert",
  [WebGLConstants.INCR_WRAP]: "increment-wrap",
  [WebGLConstants.DECR_WRAP]: "decrement-wrap",
};

function colorForGpu(color) {
  return { r: color.red, g: color.green, b: color.blue, a: color.alpha };
}

function usesConstantAlpha(factor) {
  return (
    factor === WebGLConstants.CONSTANT_ALPHA ||
    factor === WebGLConstants.ONE_MINUS_CONSTANT_ALPHA
  );
}

function usesBlendConstant(factor) {
  return (
    factor >= WebGLConstants.CONSTANT_COLOR &&
    factor <= WebGLConstants.ONE_MINUS_CONSTANT_ALPHA
  );
}

function blendConstantForGpu(blending) {
  const { color, functionSourceRgb, functionDestinationRgb } = blending;
  if (
    usesConstantAlpha(functionSourceRgb) ||
    usesConstantAlpha(functionDestinationRgb)
  ) {
    const { alpha } = color;
    return { r: alpha, g: alpha, b: alpha, a: alpha };
  }
  return colorForGpu(color);
}

function blendComponent(equation, source, destination, rgb = false) {
  const operation = blendOperations[equation];
  if (operation === "min" || operation === "max") {
    return { operation, srcFactor: "one", dstFactor: "one" };
  }
  const constantColor = WebGLConstants.CONSTANT_COLOR;
  const inverseConstantColor = WebGLConstants.ONE_MINUS_CONSTANT_COLOR;
  if (
    rgb &&
    ((usesConstantAlpha(source) &&
      (destination === constantColor ||
        destination === inverseConstantColor)) ||
      (usesConstantAlpha(destination) &&
        (source === constantColor || source === inverseConstantColor)))
  ) {
    throw new DeveloperError(
      "Constant color and constant alpha cannot be used together for RGB blending.",
    );
  }
  const srcFactor = blendFactors[source];
  const dstFactor = blendFactors[destination];
  if (srcFactor === undefined || dstFactor === undefined) {
    throw new DeveloperError(
      "The requested blend factors are unsupported by WebGPU.",
    );
  }
  return { operation, srcFactor, dstFactor };
}

function stencilFace(compare, operations) {
  return {
    compare: compareFunctions[compare],
    failOp: stencilOperations[operations.fail],
    depthFailOp: stencilOperations[operations.zFail],
    passOp: stencilOperations[operations.zPass],
  };
}

// PickFramebuffer uses one unblended RGBA attachment and a depth-stencil
// buffer. No canvas acquisition or temporary attachments are needed to warm it.
const pickTarget = {
  colors: [{ format: "rgba8unorm" }],
  depth: { format: "depth24plus-stencil8" },
  sampleCount: 1,
};

function pipelineState(command, state, passState, frame, expansion) {
  const topology = expansion?.topology ?? topologies[command.primitiveType];
  if (topology === undefined) {
    throw new DeveloperError(
      "This primitive requires conversion to a WebGPU topology.",
    );
  }
  if (state.lineWidth !== 1) {
    throw new DeveloperError(
      "WebGPU line primitives have a width of one pixel.",
    );
  }
  const primitive = {
    topology,
    frontFace: state.frontFace === WebGLConstants.CW ? "cw" : "ccw",
    cullMode: state.cull.enabled
      ? state.cull.face === WebGLConstants.FRONT
        ? "front"
        : "back"
      : "none",
  };
  if (topology.endsWith("-strip")) {
    primitive.stripIndexFormat =
      expansion?.indexBuffer.indexFormat ??
      command.vertexArray?.indexBuffer?.indexFormat;
  }

  const blendEnabled = passState?.blendingEnabled ?? state.blending.enabled;
  const blending = state.blending;
  const blend = blendEnabled
    ? {
        color: blendComponent(
          blending.equationRgb,
          blending.functionSourceRgb,
          blending.functionDestinationRgb,
          true,
        ),
        alpha: blendComponent(
          blending.equationAlpha,
          blending.functionSourceAlpha,
          blending.functionDestinationAlpha,
        ),
      }
    : undefined;
  const { red, green, blue, alpha } = state.colorMask;
  const writeMask =
    (red ? GPUColorWrite.RED : 0) |
    (green ? GPUColorWrite.GREEN : 0) |
    (blue ? GPUColorWrite.BLUE : 0) |
    (alpha ? GPUColorWrite.ALPHA : 0);

  let depthStencil;
  if (frame.depth !== undefined) {
    depthStencil = {
      format: frame.depth.format,
      depthWriteEnabled: state.depthTest.enabled && state.depthMask,
      depthCompare: state.depthTest.enabled
        ? compareFunctions[state.depthTest.func]
        : "always",
    };
    if (frame.depth.format === "stencil8") {
      delete depthStencil.depthWriteEnabled;
      delete depthStencil.depthCompare;
    }
    if (
      state.polygonOffset.enabled &&
      topology.startsWith("triangle") &&
      frame.depth.format !== "stencil8"
    ) {
      depthStencil.depthBias = Math.trunc(state.polygonOffset.units);
      depthStencil.depthBiasSlopeScale = state.polygonOffset.factor;
    }
    if (state.stencilTest.enabled) {
      const stencil = state.stencilTest;
      depthStencil.stencilFront = stencilFace(
        stencil.frontFunction,
        stencil.frontOperation,
      );
      depthStencil.stencilBack = stencilFace(
        stencil.backFunction,
        stencil.backOperation,
      );
      depthStencil.stencilReadMask = stencil.mask >>> 0;
      depthStencil.stencilWriteMask = state.stencilMask >>> 0;
    }
  }

  const coverage = state.sampleCoverage;
  let sampleMask = 0xffffffff;
  if (coverage.enabled) {
    const coveredSamples = Math.round(frame.sampleCount * coverage.value);
    sampleMask = 2 ** coveredSamples - 1;
    if (coverage.invert) {
      sampleMask = ~sampleMask >>> 0;
    }
  }

  return {
    buffers: command.vertexArray?.layouts ?? [],
    depthStencil,
    primitive,
    sampleCount: frame.sampleCount,
    sampleMask,
    targets: frame.colors.map((attachment) => ({
      format: attachment.format,
      blend,
      writeMask,
    })),
  };
}

function createRenderPassDescriptor(frame) {
  const colorAttachments = frame.colors.map((attachment) => ({
    view: attachment.attachmentView ?? attachment.view,
    resolveTarget: attachment.resolveTarget,
    loadOp: "load",
    storeOp: "store",
    clearValue: undefined,
  }));
  const attachment = frame.depth;
  let depthStencilAttachment;
  if (attachment !== undefined) {
    depthStencilAttachment = {
      view: attachment.attachmentView ?? attachment.view,
    };
    if (attachment.format.startsWith("depth")) {
      depthStencilAttachment.depthLoadOp = "load";
      depthStencilAttachment.depthStoreOp = "store";
    }
    if (attachment.format.includes("stencil")) {
      depthStencilAttachment.stencilLoadOp = "load";
      depthStencilAttachment.stencilStoreOp = "store";
    }
  }
  return { colorAttachments, depthStencilAttachment };
}

function renderPassDescriptor(frame, clear) {
  const descriptor = (frame.renderPassDescriptor ??=
    createRenderPassDescriptor(frame));
  const color = clear?.color;
  const clearColor = color === undefined ? undefined : colorForGpu(color);
  for (const attachment of descriptor.colorAttachments) {
    attachment.loadOp = color === undefined ? "load" : "clear";
    attachment.clearValue = clearColor;
  }

  const depthStencil = descriptor.depthStencilAttachment;
  if (depthStencil?.depthStoreOp !== undefined) {
    depthStencil.depthLoadOp = clear?.depth === undefined ? "load" : "clear";
    depthStencil.depthClearValue = clear?.depth;
  }
  if (depthStencil?.stencilStoreOp !== undefined) {
    depthStencil.stencilLoadOp =
      clear?.stencil === undefined ? "load" : "clear";
    depthStencil.stencilClearValue = clear?.stencil;
  }
  return descriptor;
}

const framebufferFrames = new WeakMap();
const deviceStates = new WeakMap();

function getDeviceState(device) {
  let state = deviceStates.get(device);
  if (state === undefined) {
    state = { lost: undefined, event: new Event() };
    deviceStates.set(device, state);
    device.lost.then((info) => {
      state.lost = info;
      state.event.raiseEvent(info);
    });
  }
  return state;
}

function frameForFramebuffer(framebuffer, device) {
  let frame = framebufferFrames.get(framebuffer);
  const attachmentRevision = Texture.getAttachmentRevision(device);
  if (frame?.attachmentRevision !== attachmentRevision) {
    frame = {
      attachmentRevision,
      colors: framebuffer.colorAttachments.map((attachment, index) => ({
        format: attachment.format,
        view: attachment.attachmentView ?? attachment.view,
        resolveTarget: framebuffer.resolveTextures[index]?.attachmentView,
      })),
      depth: framebuffer.depthAttachment,
      width: framebuffer.width,
      height: framebuffer.height,
      sampleCount: framebuffer.sampleCount,
    };
    framebufferFrames.set(framebuffer, frame);
  }
  return frame;
}

/**
 * Options for creating a WebGPU rendering context.
 * @typedef {object} ContextOptions
 *
 * @property {boolean} [gpuSparseUpdates=false] Use compute scatter for large sparse vertex updates.
 * @property {boolean} [gpuSplatSort=false] Use the experimental GPU sorter for eligible Gaussian splats.
 * @property {GPUDevice} [device] An initialized device supplied by the application.
 * @property {GPURequestAdapterOptions} [adapterOptions] Adapter selection options used when requesting a device.
 * @property {GPUDeviceDescriptor} [deviceDescriptor] Required limits and features for a new device.
 * @property {GPUTextureFormat} [format] The canvas texture format. Defaults to the browser's preferred format.
 * @property {GPUCanvasAlphaMode} [alphaMode="opaque"] The canvas compositing alpha mode.
 */

function sameUniformValues(left, right) {
  if (left.length !== right.length) {
    return false;
  }
  for (let i = 0; i < left.length; i++) {
    if (!Object.is(left[i], right[i])) {
      return false;
    }
  }
  return true;
}

/**
 * Owns the canvas, frame encoder, and render passes for the WebGPU renderer.
 * @private
 */
class Context {
  static create(canvas, options) {
    return Context.withDevice(
      options,
      (deviceOptions) => new Context(canvas, deviceOptions),
    );
  }

  /**
   * Prepares a shared device for hosts that run synchronous example code.
   * @returns {Promise<void>} Resolves once constructors can use the device.
   */
  static initializeDefaultDevice() {
    Context._defaultDevicePromise ??= Context.requestDeviceOptions()
      .then((options) => {
        Context._defaultDeviceOptions = { ...options, ownsDevice: false };
        options.device.lost.then(() => {
          Context._defaultDeviceOptions = undefined;
          Context._defaultDevicePromise = undefined;
        });
      })
      .catch((error) => {
        Context._defaultDevicePromise = undefined;
        throw error;
      });
    return Context._defaultDevicePromise;
  }

  static async requestDeviceOptions(options = {}) {
    const gpu = globalThis.navigator?.gpu;
    if (gpu === undefined) {
      throw new DeveloperError("WebGPU is unavailable.");
    }
    const adapter = await gpu.requestAdapter(options.adapterOptions);
    if (adapter === null) {
      throw new DeveloperError("No WebGPU adapter is available.");
    }
    const requiredFeatures = new Set(
      options.deviceDescriptor?.requiredFeatures,
    );
    for (const feature of optionalDeviceFeatures) {
      if (adapter.features.has(feature)) {
        requiredFeatures.add(feature);
      }
    }
    return {
      ...options,
      device: await adapter.requestDevice({
        ...options.deviceDescriptor,
        requiredFeatures: Array.from(requiredFeatures),
      }),
      format: options.format ?? gpu.getPreferredCanvasFormat(),
      ownsDevice: true,
    };
  }

  static async withDevice(options, create) {
    if (options?.device !== undefined) {
      return create({
        ...options,
        format:
          options.format ??
          globalThis.navigator?.gpu?.getPreferredCanvasFormat(),
      });
    }
    const deviceOptions = await Context.requestDeviceOptions(options);
    try {
      return create(deviceOptions);
    } catch (error) {
      deviceOptions.device.destroy();
      throw error;
    }
  }

  constructor(canvas, options = {}) {
    if (canvas === undefined || canvas === null) {
      throw new DeveloperError(
        "A canvas is required to create a WebGPU context.",
      );
    }
    if (
      options.device === undefined &&
      options.adapterOptions === undefined &&
      options.deviceDescriptor === undefined &&
      Context._defaultDeviceOptions !== undefined
    ) {
      const shared = Context._defaultDeviceOptions;
      options = {
        ...options,
        device: shared.device,
        format: options.format ?? shared.format,
        ownsDevice: false,
      };
    }
    if (options.device === undefined || options.format === undefined) {
      throw new DeveloperError(
        "Await Context.create or supply an initialized WebGPU device and canvas format.",
      );
    }
    this.id = createGuid();
    this.canvas = canvas;
    this.device = options.device;
    this.gpuSparseUpdates = options.gpuSparseUpdates ?? false;
    this.gpuSplatSort = options.gpuSplatSort ?? false;
    this._deviceState = getDeviceState(this.device);
    if (this.deviceLostInfo !== undefined) {
      throw new RuntimeError(
        "Cannot create a WebGPU context on a lost device.",
      );
    }
    this.format = options.format;
    this.textureCompressionFormats = Object.freeze({
      s3tc: this.s3tc,
      astc: this.astc,
      etc: this.etc,
      bc7: this.bc7,
      rgba: true,
    });
    this._alphaMode = options.alphaMode ?? "opaque";
    this._canvasContext = canvas.getContext("webgpu");
    if (this._canvasContext === null) {
      throw new DeveloperError("The canvas could not create a WebGPU context.");
    }
    this._canvasContext.configure({
      device: this.device,
      format: this.format,
      alphaMode: this._alphaMode,
      usage:
        GPUTextureUsage.RENDER_ATTACHMENT |
        GPUTextureUsage.COPY_SRC |
        GPUTextureUsage.TEXTURE_BINDING,
    });
    this._ownsDevice = options.ownsDevice ?? false;
    this._onDestroy = options.onDestroy;
    this._pipelineCache = new PipelineCache(this.device);
    this._bindGroups = new BindGroupCache();
    this._uniformBufferPool = new BufferUploadPool(
      this.device,
      GPUBufferUsage.UNIFORM,
      this.device.limits.minUniformBufferOffsetAlignment,
    );
    this.shaderCache = new ShaderCache(this);
    this._resourcesToDestroy = [];
    this._abortedFrames = 0;
    this._encoder = undefined;
    this._pass = undefined;
    this._framebuffer = undefined;
    this._surface = undefined;
    this._surfaceDepth = undefined;
    this._surfaceSize = undefined;
    this._passViewport = new Float64Array(6);
    this._passBindGroups = [];
    this._passVertexBindings = { buffers: [], offsets: [] };
    this._passScissorRectangle = new Float64Array(4);
    const limits = this.device.limits;
    const maximumDimension = limits.maxTextureDimension2D;
    ContextLimits._maximumCubeMapSize = maximumDimension;
    ContextLimits._maximumTextureFilterAnisotropy = 16;
    ContextLimits._maximumTextureImageUnits =
      limits.maxSampledTexturesPerShaderStage;
    ContextLimits._maximumVertexTextureImageUnits =
      limits.maxSampledTexturesPerShaderStage;
    ContextLimits._maximumCombinedTextureImageUnits =
      2 * limits.maxSampledTexturesPerShaderStage;
    ContextLimits._maximumVertexAttributes = limits.maxVertexAttributes;
    const uniformVectors = Math.floor(limits.maxUniformBufferBindingSize / 16);
    ContextLimits._maximumVertexUniformVectors = uniformVectors;
    ContextLimits._maximumFragmentUniformVectors = uniformVectors;
    ContextLimits._maximumVaryingVectors = limits.maxInterStageShaderVariables;
    ContextLimits._minimumAliasedPointSize = 1;
    ContextLimits._maximumAliasedPointSize = 1;
    ContextLimits._highpFloatSupported = true;
    ContextLimits._highpIntSupported = true;
    ContextLimits._maximumDrawBuffers = limits.maxColorAttachments;
    ContextLimits._maximumColorAttachments = limits.maxColorAttachments;
    ContextLimits._maximumSamples = 4;
    ContextLimits._maximumViewportWidth = maximumDimension;
    ContextLimits._maximumViewportHeight = maximumDimension;
    ContextLimits._maximumTextureSize = maximumDimension;
    ContextLimits._maximumRenderbufferSize = maximumDimension;
    ContextLimits._maximum3DTextureSize =
      this.device.limits.maxTextureDimension3D;
    this.cache = {};
    this.textureCache = new TextureCache();
    this.uniformState = new UniformState();
    this._defaultRenderState = new RenderState();
    this._pickObjects = new Map();
    this._nextPickColor = 0;
    this.deviceLost = new Event();
    this._removeDeviceLostListener = this._deviceState.event.addEventListener(
      (info) => this.deviceLost.raiseEvent(info),
    );
  }

  get deviceLostInfo() {
    return this._deviceState.lost;
  }

  get maximumCubeMapSize() {
    return this.maximumTextureSize;
  }

  get framebufferHeight() {
    return this._frame?.height ?? this.drawingBufferHeight;
  }

  get drawingBufferWidth() {
    return this.canvas.width;
  }

  get drawingBufferHeight() {
    return this.canvas.height;
  }

  get maximumTextureSize() {
    return this.device.limits.maxTextureDimension2D;
  }

  get elementIndexUint() {
    return true;
  }

  get instancedArrays() {
    return true;
  }

  get colorBufferHalfFloat() {
    return true;
  }

  get supportsTextureLod() {
    return true;
  }

  get fragmentDepth() {
    return true;
  }

  get s3tc() {
    return this.device.features.has("texture-compression-bc");
  }

  get bc7() {
    return this.s3tc;
  }

  get astc() {
    return this.device.features.has("texture-compression-astc");
  }

  get etc() {
    return this.device.features.has("texture-compression-etc2");
  }

  get supportsBasis() {
    return true;
  }

  get stencilBuffer() {
    return this.stencilBits !== 0;
  }

  get stencilBits() {
    return 8;
  }

  get floatingPointTexture() {
    return true;
  }

  get halfFloatingPointTexture() {
    return true;
  }

  get textureFloatLinear() {
    return this.device.features.has("float32-filterable");
  }

  get textureHalfFloatLinear() {
    return true;
  }

  get depthTexture() {
    return true;
  }

  get msaa() {
    return true;
  }

  get defaultTexture() {
    if (this._defaultTexture === undefined) {
      this._defaultTexture = new Texture({
        context: this,
        source: {
          width: 1,
          height: 1,
          arrayBufferView: new Uint8Array([255, 255, 255, 255]),
        },
      });
    }
    return this._defaultTexture;
  }

  get emptyGlobeDepthTexture() {
    if (this._emptyGlobeDepthTexture === undefined) {
      this._emptyGlobeDepthTexture = new Texture({
        context: this,
        source: {
          width: 1,
          height: 1,
          arrayBufferView: new Uint8Array(4),
        },
      });
    }
    return this._emptyGlobeDepthTexture;
  }

  get defaultNormalTexture() {
    if (this._defaultNormalTexture === undefined) {
      this._defaultNormalTexture = new Texture({
        context: this,
        source: {
          width: 1,
          height: 1,
          arrayBufferView: new Uint8Array([128, 128, 255, 255]),
        },
      });
    }
    return this._defaultNormalTexture;
  }

  get defaultEmissiveTexture() {
    if (this._defaultEmissiveTexture === undefined) {
      this._defaultEmissiveTexture = new Texture({
        context: this,
        source: {
          width: 1,
          height: 1,
          arrayBufferView: new Uint8Array([0, 0, 0, 255]),
        },
      });
    }
    return this._defaultEmissiveTexture;
  }

  get defaultCubeMap() {
    if (this._defaultCubeMap === undefined) {
      const face = {
        width: 1,
        height: 1,
        arrayBufferView: new Uint8Array([255, 255, 255, 255]),
      };
      const source = Object.fromEntries(
        Array.from(CubeMap.faceNames(), (name) => [name, face]),
      );
      this._defaultCubeMap = new CubeMap({ context: this, source });
    }
    return this._defaultCubeMap;
  }

  getViewportQuadVertexArray() {
    if (this.cache.viewportQuad === undefined) {
      this.cache.viewportQuad = VertexArray.fromGeometry({
        context: this,
        attributeLocations: { position: 0, textureCoordinates: 1 },
        geometry: {
          attributes: {
            position: {
              componentDatatype: ComponentDatatype.FLOAT,
              componentsPerAttribute: 2,
              values: new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]),
            },
            textureCoordinates: {
              componentDatatype: ComponentDatatype.FLOAT,
              componentsPerAttribute: 2,
              values: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
            },
          },
          indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
        },
      });
    }
    return this.cache.viewportQuad;
  }

  createViewportQuadCommand(fragmentShaderSource, overrides = {}) {
    return new DrawCommand({
      ...overrides,
      count: 3,
      shaderProgram: ShaderProgram.fromCache({
        context: this,
        vertexShaderSource: viewportTriangle,
        fragmentShaderSource,
        fragmentShaderEntryPoint: overrides.fragmentShaderEntryPoint,
        oitFragmentEntryPoint: overrides.oitFragmentEntryPoint,
        getBindGroups: overrides.getBindGroups,
        textureBindings: overrides.textureBindings,
        uniformBinding: overrides.uniformBinding,
        bindGroupLayouts: overrides.bindGroupLayouts,
        bindingKey: overrides.bindingKey,
      }),
    });
  }

  getObjectByPickColor(pickColor) {
    if (pickColor === undefined) {
      throw new DeveloperError("A pick color is required.");
    }
    return this._pickObjects.get(pickColor);
  }

  createPickId(object) {
    if (object === undefined) {
      throw new DeveloperError("A pick ID requires an object.");
    }
    if (this._nextPickColor === 0xffffffff) {
      throw new RuntimeError("Out of unique Pick IDs.");
    }
    const key = ++this._nextPickColor;
    this._pickObjects.set(key, object);
    return new PickId(this._pickObjects, key, Color.fromRgba(key));
  }

  beginFrame() {
    const lost = this.deviceLostInfo;
    if (lost !== undefined) {
      throw new RuntimeError(
        `WebGPU device lost (${lost.reason}). ${lost.message}`,
      );
    }
    if (this._encoder !== undefined) {
      throw new DeveloperError(
        "End the current frame before beginning another.",
      );
    }
    this._encoder = this.device.createCommandEncoder();
  }

  endFrame() {
    if (this._encoder === undefined) {
      return;
    }
    this._endPass();
    try {
      const commands = this._encoder.finish();
      this._uniformBufferPool.upload();
      this._storageBufferPool?.upload();
      this._vertexBufferPool?.upload();
      this.device.queue.submit([commands]);
    } catch (error) {
      ++this._abortedFrames;
      throw error;
    } finally {
      this._resetFrame();
    }
  }

  executeOffscreen(command) {
    if (this._encoder !== undefined) {
      command.execute(this);
      return;
    }
    this.beginFrame();
    try {
      command.execute(this);
      this.endFrame();
    } catch (error) {
      this.abortFrame();
      throw error;
    }
  }

  abortFrame() {
    if (this._encoder === undefined) {
      return;
    }
    ++this._abortedFrames;
    this._pendingClear = undefined;
    this._endPass();
    this._resetFrame();
  }

  _resetFrame() {
    this._encoder = undefined;
    this._surface = undefined;
    this._frame = undefined;
    this._sharedUniformBindGroups = undefined;
    this._uniformBufferPool.reset();
    this._storageBufferPool?.reset();
    this._vertexBufferPool?.reset();
    for (const resource of this._resourcesToDestroy) {
      resource.destroy();
    }
    this._resourcesToDestroy.length = 0;
    this.shaderCache.destroyReleasedShaderPrograms();
  }

  allocateUniformBuffer(data) {
    return this._uniformBufferPool.allocate(data);
  }

  allocateVertexBuffer(data) {
    this._vertexBufferPool ??= new BufferUploadPool(
      this.device,
      GPUBufferUsage.VERTEX,
      4,
    );
    return this._vertexBufferPool.allocate(data);
  }

  allocateStorageBuffer(data) {
    this._storageBufferPool ??= new BufferUploadPool(
      this.device,
      GPUBufferUsage.STORAGE,
      this.device.limits.minStorageBufferOffsetAlignment,
    );
    return this._storageBufferPool.allocate(data);
  }

  // Group zero is owned by the draw. Only reuse it when all resources,
  // including offsets and sizes within the upload pools, still match.
  getBindGroup(pipeline, owner, entries) {
    return this._bindGroups.get(this.device, pipeline, owner, entries);
  }

  getUniformBindGroup(pipeline, owner, values) {
    return this.getBindGroup(pipeline, owner, [
      { binding: 0, resource: this.allocateUniformBuffer(values) },
    ]);
  }

  // Uniform-only draws can share packed data until the draw state changes.
  getDrawStateUniformBindGroup(pipeline, pack, variant) {
    this._sharedUniformBindGroups ??= new WeakMap();
    const cache = this._sharedUniformBindGroups;
    const revision = this.uniformState._drawUniformRevision;
    const previous = cache.get(pipeline);
    if (
      previous !== undefined &&
      previous.pack === pack &&
      previous.revision === revision &&
      previous.variant === variant
    ) {
      return previous.bindGroup;
    }

    const bindGroup = this.getUniformBindGroup(
      pipeline,
      pipeline,
      pack(this.uniformState),
    );
    cache.set(pipeline, { pack, revision, variant, bindGroup });
    return bindGroup;
  }

  // Reuse the last identical group for uniform-only draws in this frame.
  getSharedUniformBindGroup(pipeline, values) {
    this._sharedUniformBindGroups ??= new WeakMap();
    const cache = this._sharedUniformBindGroups;
    const previous = cache.get(pipeline);
    if (
      previous?.values !== undefined &&
      sameUniformValues(values, previous.values)
    ) {
      return previous.bindGroup;
    }

    const bindGroup = this.getUniformBindGroup(pipeline, pipeline, values);
    if (previous?.values?.length === values.length) {
      previous.values.set(values);
      previous.bindGroup = bindGroup;
    } else {
      cache.set(pipeline, { values: values.slice(), bindGroup });
    }
    return bindGroup;
  }

  destroyAfterFrame(resource) {
    if (this._encoder === undefined) {
      resource.destroy();
    } else {
      this._resourcesToDestroy.push(resource);
    }
  }

  copyTexture(source, destination, size) {
    if (this._encoder !== undefined) {
      this._endPass();
      this._encoder.copyTextureToTexture(source, destination, size);
      return;
    }
    const encoder = this.device.createCommandEncoder();
    encoder.copyTextureToTexture(source, destination, size);
    this.device.queue.submit([encoder.finish()]);
  }

  copyFramebufferToTexture(
    destination,
    x = 0,
    y = 0,
    sourceX = 0,
    sourceY = 0,
    width = destination.width,
    height = destination.height,
    framebuffer,
    layer = 0,
    mipLevel = 0,
  ) {
    const target = framebuffer ?? this._framebuffer;
    const attachment =
      target?.resolveTextures[0] ?? target?.colorAttachments[0];
    const source = attachment?.gpuTexture ?? this._getSurface().texture;
    const sourceFormat = attachment?.format ?? this.format;
    const sourceLayer = attachment?.layer ?? 0;
    const sourceWidth = attachment?.width ?? this.drawingBufferWidth;
    const sourceHeight = attachment?.height ?? this.drawingBufferHeight;
    const destinationWidth = Math.max(1, destination.width >> mipLevel);
    const destinationHeight = Math.max(1, destination.height >> mipLevel);
    if (
      ![x, y, sourceX, sourceY, width, height, layer, mipLevel].every(
        Number.isSafeInteger,
      ) ||
      x < 0 ||
      y < 0 ||
      sourceX < 0 ||
      sourceY < 0 ||
      width <= 0 ||
      height <= 0 ||
      x + width > destinationWidth ||
      y + height > destinationHeight ||
      sourceX + width > sourceWidth ||
      sourceY + height > sourceHeight ||
      layer < 0 ||
      layer >= destination.layers ||
      mipLevel < 0 ||
      mipLevel >= destination.mipLevelCount
    ) {
      throw new DeveloperError(
        "Framebuffer copy region is outside the source or destination.",
      );
    }
    if (
      (target !== undefined && attachment === undefined) ||
      !(source.usage & GPUTextureUsage.COPY_SRC) ||
      !(destination.gpuTexture.usage & GPUTextureUsage.COPY_DST)
    ) {
      throw new DeveloperError(
        "Framebuffer copying requires a readable color attachment and a writable texture.",
      );
    }

    const sourceTop = sourceHeight - sourceY - height;
    const destinationTop = destinationHeight - y - height;
    if (sourceFormat === destination.format) {
      this.copyTexture(
        { texture: source, origin: [sourceX, sourceTop, sourceLayer] },
        {
          texture: destination.gpuTexture,
          mipLevel,
          origin: [x, destinationTop, layer],
        },
        [width, height],
      );
      return;
    }

    const isColorFormat = (format) =>
      (format.startsWith("rgba") || format.startsWith("bgra")) &&
      (format.endsWith("unorm") || format.endsWith("float"));
    if (!isColorFormat(sourceFormat) || !isColorFormat(destination.format)) {
      throw new DeveloperError("Framebuffer copy formats are incompatible.");
    }

    const sourceView = source.createView({
      dimension: "2d",
      baseArrayLayer: sourceLayer,
      arrayLayerCount: 1,
      mipLevelCount: 1,
    });
    const destinationView = destination.gpuTexture.createView({
      dimension: "2d",
      baseArrayLayer: layer,
      arrayLayerCount: 1,
      baseMipLevel: mipLevel,
      mipLevelCount: 1,
    });
    const output = new Framebuffer({
      colorTextures: [
        {
          view: destinationView,
          format: destination.format,
          width: destinationWidth,
          height: destinationHeight,
          sampleCount: 1,
        },
      ],
      destroyAttachments: false,
    });
    const offset = new Int32Array([
      sourceX - x,
      sourceTop - destinationTop,
      0,
      0,
    ]);
    const command = this.createViewportQuadCommand(copyFramebufferColor, {
      framebuffer: output,
      bindingKey: "copyFramebufferColor",
      textureBindings: ["source"],
      uniformMap: {
        source: () => ({ view: sourceView }),
        offset: () => offset,
      },
      uniformBinding: (uniforms) => uniforms.offset(),
      renderState: RenderState.fromCache({ viewport: { x, y, width, height } }),
    });
    try {
      this.executeOffscreen(command);
    } finally {
      this._endPass();
      command.shaderProgram.destroy();
      output.destroy();
    }
  }

  generateMipmaps(texture) {
    this._endPass();
    const encoder = this._encoder ?? this.device.createCommandEncoder();
    if (texture.depth === undefined) {
      generateMipmaps(this.device, encoder, texture);
    } else {
      generateVolumeMipmaps(this.device, encoder, texture);
    }
    if (this._encoder === undefined) {
      this.device.queue.submit([encoder.finish()]);
    }
  }

  _getSurface() {
    if (this._surface !== undefined) {
      return this._surface;
    }
    const width = this.drawingBufferWidth;
    const height = this.drawingBufferHeight;
    if (
      this._surfaceSize?.width !== width ||
      this._surfaceSize?.height !== height
    ) {
      this._surfaceDepth?.texture.destroy();
      const format = "depth24plus-stencil8";
      const texture = this.device.createTexture({
        size: [width, height],
        format,
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
      this._surfaceDepth = { texture, view: texture.createView(), format };
      this._surfaceSize = { width, height };
    }
    const texture = this._canvasContext.getCurrentTexture();
    const surface = {
      texture,
      colors: [{ view: texture.createView(), format: this.format }],
      depth: this._surfaceDepth,
      width,
      height,
      sampleCount: 1,
    };
    if (this._encoder !== undefined) {
      this._surface = surface;
    }
    return surface;
  }

  _endPass() {
    this._flushClear();
    this._pass?.end();
    this._pass = undefined;
    this._framebuffer = undefined;
    this._passPipeline = undefined;
    this._lastPipelineLookup = undefined;
    this._passBindGroups.length = 0;
    this._passVertexBindings.buffers.length = 0;
    this._passIndexBuffer = undefined;
  }

  _flushClear() {
    const pending = this._pendingClear;
    if (pending !== undefined) {
      this._pendingClear = undefined;
      this._openPass(pending.frame, pending.clear);
    }
  }

  _beginPass(framebuffer) {
    if (this._encoder === undefined) {
      throw new DeveloperError("Begin a frame before clearing or drawing.");
    }
    if (this._framebuffer === framebuffer) {
      if (this._pendingClear !== undefined) {
        this._flushClear();
      }
      if (this._pass !== undefined) {
        return;
      }
    }
    this._endPass();
    this._framebuffer = framebuffer;
    this._openPass(
      framebuffer === undefined
        ? this._getSurface()
        : frameForFramebuffer(framebuffer, this.device),
    );
  }

  _openPass(frame, clear) {
    this._pass = this._encoder.beginRenderPass(
      renderPassDescriptor(frame, clear),
    );
    this._frame = frame;
    this._passViewport[0] = NaN;
    this._passScissorEnabled = false;
    this._passBlendState = undefined;
    this._passStencilReference = 0;
  }

  _queueClear(framebuffer, clear) {
    if (this._encoder === undefined) {
      throw new DeveloperError("Begin a frame before clearing or drawing.");
    }

    // Combine consecutive attachment clears before the first draw. A different
    // target, copy, compute pass, or readback still flushes them in order.
    if (this._pendingClear === undefined || this._framebuffer !== framebuffer) {
      this._endPass();
      this._framebuffer = framebuffer;
      this._pendingClear = {
        frame:
          framebuffer === undefined
            ? this._getSurface()
            : frameForFramebuffer(framebuffer, this.device),
        clear: {},
      };
    }
    const pending = this._pendingClear.clear;
    if (clear.color !== undefined) {
      pending.color = Color.clone(clear.color, pending.color);
    }
    if (clear.depth !== undefined) {
      pending.depth = clear.depth;
    }
    if (clear.stencil !== undefined) {
      pending.stencil = clear.stencil;
    }
  }

  // Picking can choose a smaller attachment after culling. Once a pass has
  // started, redirecting a later draw would lose its color or depth history.
  redirectPendingClear(source, target) {
    if (this._framebuffer !== source || this._pendingClear === undefined) {
      return false;
    }
    this._pendingClear.frame = frameForFramebuffer(target, this.device);
    this._framebuffer = target;
    return true;
  }

  clear(command, passState) {
    const state = command.renderState;
    const colorMask = state?.colorMask;
    const scissor = passState?.scissorTest ?? state?.scissorTest;
    const framebuffer = command.framebuffer ?? passState?.framebuffer;
    const clear = {
      color: command.color,
      depth: state?.depthMask === false ? undefined : command.depth,
      stencil: command.stencil,
    };
    if (
      clear.color === undefined &&
      clear.depth === undefined &&
      clear.stencil === undefined
    ) {
      return;
    }

    const maskedColor =
      clear.color !== undefined &&
      colorMask !== undefined &&
      Object.values(colorMask).includes(false);
    const maskedStencil =
      clear.stencil !== undefined &&
      state !== undefined &&
      state.stencilMask >>> 0 !== 0xffffffff;
    if (scissor?.enabled || maskedColor || maskedStencil) {
      this._beginPass(framebuffer);
      clearFramebuffer(this, framebuffer, this._frame, clear, state, scissor);
    } else {
      this._queueClear(framebuffer, clear);
    }
  }

  precompilePickPipeline(command) {
    const program = command.shaderProgram;
    if (
      this.device.createRenderPipelineAsync === undefined ||
      this.deviceLostInfo !== undefined
    ) {
      return;
    }
    return this._pipelineCache.getPipeline(
      program,
      () => pipelineState(command, command.renderState, undefined, pickTarget),
      undefined,
      true,
    );
  }

  draw(command, passState) {
    //>>includeStart('debug', pragmas.debug);
    if (command?.shaderProgram === undefined) {
      throw new DeveloperError("A draw command requires a shader program.");
    }
    if ((command.offset ?? 0) < 0 || (command.instanceCount ?? 0) < 0) {
      throw new DeveloperError(
        "Draw offsets and instance counts must be nonnegative.",
      );
    }
    if (
      command.indirectBuffer !== undefined &&
      (command.vertexArray?.indexBuffer !== undefined ||
        command.primitiveType === PrimitiveType.TRIANGLE_FAN ||
        command.primitiveType === PrimitiveType.LINE_LOOP)
    ) {
      throw new DeveloperError(
        "Indirect draws require non-indexed native primitives.",
      );
    }
    if (
      command.vertexArray === undefined &&
      command.count === undefined &&
      command.indirectBuffer === undefined
    ) {
      throw new DeveloperError(
        "A draw command requires vertices or an explicit count.",
      );
    }
    //>>includeEnd('debug');

    const state = command.renderState ?? this._defaultRenderState;
    if (
      state.cull.enabled &&
      state.cull.face === WebGLConstants.FRONT_AND_BACK
    ) {
      return;
    }
    const framebuffer = command.framebuffer ?? passState?.framebuffer;
    //>>includeStart('debug', pragmas.debug);
    if (
      framebuffer !== undefined &&
      state.depthTest.enabled &&
      !framebuffer.hasDepthAttachment
    ) {
      throw new DeveloperError("Depth testing requires a depth attachment.");
    }
    //>>includeEnd('debug');
    let expansion;
    if (
      command.primitiveType === PrimitiveType.TRIANGLE_FAN ||
      command.primitiveType === PrimitiveType.LINE_LOOP
    ) {
      if (this._encoder === undefined) {
        throw new DeveloperError("Begin a frame before drawing.");
      }
      expansion = expandPrimitiveIndices(command, this);
      if (expansion === undefined) {
        return;
      }
    }
    this._beginPass(framebuffer);
    const pass = this._pass;
    const frame = this._frame;
    const viewport =
      state.viewport ??
      passState?.viewport ??
      (frame.viewport ??= {
        x: 0,
        y: 0,
        width: frame.width,
        height: frame.height,
      });
    const { x, y, width, height } = viewport;
    const { near, far } = state.depthRange;
    const previous = this._passViewport;
    if (
      x !== previous[0] ||
      y !== previous[1] ||
      width !== previous[2] ||
      height !== previous[3] ||
      near !== previous[4] ||
      far !== previous[5]
    ) {
      //>>includeStart('debug', pragmas.debug);
      if (width > this.maximumTextureSize || height > this.maximumTextureSize) {
        throw new DeveloperError(
          "The viewport exceeds the WebGPU device's maximum dimensions.",
        );
      }
      //>>includeEnd('debug');
      pass.setViewport(x, frame.height - y - height, width, height, near, far);
      previous[0] = x;
      previous[1] = y;
      previous[2] = width;
      previous[3] = height;
      previous[4] = near;
      previous[5] = far;
      this.uniformState.viewport = viewport;
    }

    const scissor = passState?.scissorTest ?? state.scissorTest;
    if (scissor.enabled) {
      const { x, y, width, height } = scissor.rectangle;
      const previousScissor = this._passScissorRectangle;
      if (
        !this._passScissorEnabled ||
        x !== previousScissor[0] ||
        y !== previousScissor[1] ||
        width !== previousScissor[2] ||
        height !== previousScissor[3]
      ) {
        const left = Math.min(frame.width, Math.max(0, x));
        const bottom = Math.min(frame.height, Math.max(0, y));
        const right = Math.min(frame.width, Math.max(left, x + width));
        const top = Math.min(frame.height, Math.max(bottom, y + height));
        pass.setScissorRect(
          left,
          frame.height - top,
          right - left,
          top - bottom,
        );
        previousScissor[0] = x;
        previousScissor[1] = y;
        previousScissor[2] = width;
        previousScissor[3] = height;
        this._passScissorEnabled = true;
      }
    } else if (this._passScissorEnabled) {
      pass.setScissorRect(0, 0, frame.width, frame.height);
      this._passScissorEnabled = false;
    }

    if (passState?.blendingEnabled ?? state.blending.enabled) {
      const blending = state.blending;
      if (blending !== this._passBlendState) {
        if (
          usesBlendConstant(blending.functionSourceRgb) ||
          usesBlendConstant(blending.functionDestinationRgb) ||
          usesBlendConstant(blending.functionSourceAlpha) ||
          usesBlendConstant(blending.functionDestinationAlpha)
        ) {
          pass.setBlendConstant(blendConstantForGpu(blending));
        }
        this._passBlendState = Object.isFrozen(blending) ? blending : undefined;
      }
    }
    const reference = state.stencilTest.reference >>> 0;
    if (reference !== this._passStencilReference) {
      pass.setStencilReference(reference);
      this._passStencilReference = reference;
    }

    this.uniformState.model = command.modelMatrix ?? Matrix4.IDENTITY;
    const commandProgram = command.shaderProgram;
    const prepared = commandProgram.prepareBindings?.(
      commandProgram,
      command,
      this,
    );
    const program =
      prepared?.program ?? commandProgram.getProgramForDraw(command, this);
    const cache = this._pipelineCache;
    let pipeline;
    if (
      state === this._defaultRenderState ||
      (state instanceof RenderState && state.id > 0)
    ) {
      frame.pipelineFormatKey ??= [
        frame.sampleCount,
        frame.depth?.format,
        ...frame.colors.map(({ format }) => format),
      ].join("/");
      const binding = command.vertexArray;
      const vertices =
        binding === undefined ? "" : cache.getVertexLayoutKey(binding.layouts);
      const indices = expansion?.indexBuffer ?? binding?.indexBuffer;
      const indexFormat = indices?.indexFormat;
      const primitiveType = command.primitiveType;
      const blending = passState?.blendingEnabled ?? state.blending.enabled;
      const previous = this._lastPipelineLookup;
      if (
        previous?.program === program &&
        previous.state === state &&
        previous.primitiveType === primitiveType &&
        previous.indexFormat === indexFormat &&
        previous.blending === blending &&
        previous.vertices === vertices
      ) {
        pipeline = previous.pipeline;
      } else {
        const key = `cached:${state.id}/${primitiveType}/${indexFormat}/${blending}/${frame.pipelineFormatKey}/${vertices}`;
        pipeline = cache.getPipeline(
          program,
          () => pipelineState(command, state, passState, frame, expansion),
          key,
        );
        this._lastPipelineLookup = {
          program,
          state,
          primitiveType,
          indexFormat,
          blending,
          vertices,
          pipeline,
        };
      }
    } else {
      pipeline = cache.getPipeline(program, () =>
        pipelineState(command, state, passState, frame, expansion),
      );
    }
    if (pipeline !== this._passPipeline) {
      pass.setPipeline(pipeline);
      this._passPipeline = pipeline;
    }
    const bindGroups =
      prepared === undefined
        ? program.getBindGroups?.(pipeline, command, this)
        : [this.getBindGroup(pipeline, command, prepared.entries)];
    const additionalBindGroups = program.getAdditionalBindGroups?.(
      pipeline,
      command,
      this,
    );
    // A derived program can add shadow bindings. Keep the base program's
    // array reusable across draws without allocating a concatenated array.
    const baseCount = bindGroups?.length ?? 0;
    const groupCount = baseCount + (additionalBindGroups?.length ?? 0);
    for (let index = 0; index < groupCount; index++) {
      const bindGroup =
        index < baseCount
          ? bindGroups[index]
          : additionalBindGroups[index - baseCount];
      if (
        bindGroup !== undefined &&
        bindGroup !== this._passBindGroups[index]
      ) {
        pass.setBindGroup(index, bindGroup);
        this._passBindGroups[index] = bindGroup;
      }
    }
    const vertexArray = command.vertexArray;
    vertexArray?.bind(pass, false, this._passVertexBindings);
    const indexBuffer = expansion?.indexBuffer ?? vertexArray?.indexBuffer;
    const instances = command.instanceCount || 1;
    if (indexBuffer !== undefined) {
      if (indexBuffer !== this._passIndexBuffer) {
        pass.setIndexBuffer(indexBuffer._getBuffer(), indexBuffer.indexFormat);
        this._passIndexBuffer = indexBuffer;
      }
      if (command.indirectBuffer !== undefined && expansion === undefined) {
        pass.drawIndexedIndirect(command.indirectBuffer, 0);
      } else {
        pass.drawIndexed(
          expansion?.indexCount ?? command.count ?? indexBuffer.numberOfIndices,
          instances,
          expansion === undefined ? command.offset : 0,
        );
      }
    } else if (command.indirectBuffer !== undefined) {
      pass.drawIndirect(command.indirectBuffer, 0);
    } else {
      const count = command.count ?? vertexArray?.numberOfVertices;
      if (count === undefined) {
        throw new DeveloperError(
          "A draw requires a count or a vertex array with a known vertex count.",
        );
      }
      pass.draw(count, instances, command.offset);
    }
  }

  async readPixels({
    framebuffer,
    colorAttachment = 0,
    x = 0,
    y = 0,
    width,
    height,
    timeoutMs,
  } = {}) {
    const surface = framebuffer === undefined ? this._surface : undefined;
    const attachment =
      surface === undefined
        ? (framebuffer?.resolveTextures[colorAttachment] ??
          framebuffer?.getColorTexture(colorAttachment))
        : {
            gpuTexture: surface.texture,
            format: this.format,
            width: surface.width,
            height: surface.height,
            sampleCount: 1,
          };
    const ArrayType = readbackTypes[attachment?.format];
    if (attachment?.sampleCount !== 1 || ArrayType === undefined) {
      throw new DeveloperError(
        "Readback requires an active canvas or a single-sample framebuffer texture in a supported format.",
      );
    }
    width ??= attachment.width - x;
    height ??= attachment.height - y;
    if (
      ![x, y, width, height].every(Number.isSafeInteger) ||
      x < 0 ||
      y < 0 ||
      width <= 0 ||
      height <= 0 ||
      x + width > attachment.width ||
      y + height > attachment.height
    ) {
      throw new DeveloperError(
        "Readback dimensions are outside the framebuffer.",
      );
    }
    const channels = attachment.format === "r32float" ? 1 : 4;
    const rowSize = width * channels * ArrayType.BYTES_PER_ELEMENT;
    const bytesPerRow = Math.ceil(rowSize / 256) * 256;
    const size = bytesPerRow * height;
    const smallReadback = size <= smallReadbackBufferSize;
    const available = smallReadback ? this._smallReadbackBuffer : undefined;
    if (available !== undefined) {
      this._smallReadbackBuffer = undefined;
    }
    const staging =
      available ??
      this.device.createBuffer({
        size: smallReadback ? smallReadbackBufferSize : size,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
    let timeout;
    let reusable = false;
    try {
      const encoder = this._encoder ?? this.device.createCommandEncoder();
      this._endPass();
      encoder.copyTextureToBuffer(
        {
          texture: attachment.gpuTexture,
          origin: [x, attachment.height - y - height, attachment.layer ?? 0],
        },
        { buffer: staging, bytesPerRow },
        [width, height],
      );
      if (this._encoder === undefined) {
        this.device.queue.submit([encoder.finish()]);
      } else {
        this.endFrame();
      }
      const mapped = staging.mapAsync(GPUMapMode.READ, 0, size);
      if (timeoutMs === undefined) {
        await mapped;
      } else {
        await new Promise((resolve, reject) => {
          timeout = setTimeout(
            () => reject(new RuntimeError("Pixel readback timed out.")),
            timeoutMs,
          );
          mapped.then(resolve, reject);
        });
      }
      const source = new Uint8Array(staging.getMappedRange(0, size));
      const result = new Uint8Array(rowSize * height);
      for (let row = 0; row < height; row++) {
        const offset = (height - row - 1) * bytesPerRow;
        result.set(source.subarray(offset, offset + rowSize), row * rowSize);
      }
      if (attachment.format === "bgra8unorm") {
        for (let i = 0; i < result.length; i += 4) {
          const blue = result[i];
          result[i] = result[i + 2];
          result[i + 2] = blue;
        }
      }
      if (
        surface !== undefined &&
        this._alphaMode === "opaque" &&
        ArrayType === Uint8Array
      ) {
        for (let i = 3; i < result.length; i += 4) {
          result[i] = 255;
        }
      }
      staging.unmap();
      reusable = true;
      return new ArrayType(result.buffer);
    } finally {
      clearTimeout(timeout);
      if (
        reusable &&
        smallReadback &&
        !this._destroyed &&
        this._smallReadbackBuffer === undefined
      ) {
        this._smallReadbackBuffer = staging;
      } else {
        staging.destroy();
      }
    }
  }

  isDestroyed() {
    return this._destroyed === true;
  }

  destroy() {
    this._destroyed = true;
    this._removeDeviceLostListener();
    this.abortFrame();
    this._uniformBufferPool.destroy();
    this._storageBufferPool?.destroy();
    this._vertexBufferPool?.destroy();
    this._smallReadbackBuffer?.destroy();
    this._smallReadbackBuffer = undefined;
    this.shaderCache.destroy();
    this.textureCache.destroy();
    this._defaultTexture?.destroy();
    this._emptyGlobeDepthTexture?.destroy();
    this._defaultNormalTexture?.destroy();
    this._defaultEmissiveTexture?.destroy();
    this._defaultCubeMap?.destroy();
    for (const resource of Object.values(this.cache)) {
      resource?.destroy?.();
    }
    this._pickObjects.clear();
    this._canvasContext.unconfigure();
    this._surfaceDepth?.texture.destroy();
    if (this._ownsDevice) {
      this.device.destroy();
    }
    this._onDestroy?.();
  }
}

export default Context;
