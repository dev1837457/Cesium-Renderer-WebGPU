import {
  AttributeCompression,
  BoundingSphere,
  Cartesian2,
  Cartesian3,
  Cartesian4,
  Check,
  Color,
  FixedFrameTransforms,
  Math as CesiumMath,
  Matrix4,
  PrimitiveType,
  defined,
  destroyObject,
} from "@cesium/core";
import Buffer from "../Renderer/Buffer.js";
import BufferUsage from "../Renderer/BufferUsage.js";
import DrawCommand from "../Renderer/DrawCommand.js";
import Pass from "../Renderer/Pass.js";
import RenderState from "../Renderer/RenderState.js";
import ShaderProgram from "../Renderer/ShaderProgram.js";
import VertexArray from "../Renderer/VertexArray.js";
import MersenneTwister from "mersenne-twister";
import BlendingState from "./BlendingState.js";
import Cesium3DTileBatchTable from "./Cesium3DTileBatchTable.js";
import DracoLoader from "./DracoLoader.js";
import clippingPlanesShader from "../Shaders/WebGPU/ClippingPlanes.js";
import pointCloudShader from "../Shaders/WebGPU/PointCloud.js";
import weightedTranslucency from "../Shaders/WebGPU/WeightedTranslucency.js";
import PntsParser from "./PntsParser.js";
import SceneMode from "./SceneMode.js";
import ShadowMode from "./ShadowMode.js";
import SplitDirection from "./SplitDirection.js";
import StencilConstants from "./StencilConstants.js";

const DecodingState = {
  NEEDS_DECODE: 0,
  DECODING: 1,
  READY: 2,
  FAILED: 3,
};

/**
 * Represents the contents of a
 * {@link https://github.com/CesiumGS/3d-tiles/tree/main/specification/TileFormats/PointCloud|Point Cloud}
 * tile. Used internally by {@link TimeDynamicPointCloud}.
 *
 * @alias PointCloud
 * @constructor
 *
 * @see TimeDynamicPointCloud
 *
 * @private
 */
function PointCloud(options) {
  //>>includeStart('debug', pragmas.debug);
  Check.typeOf.object("options", options);
  Check.typeOf.object("options.arrayBuffer", options.arrayBuffer);
  //>>includeEnd('debug');

  // Hold onto the payload until the render resources are created
  this._parsedContent = undefined;

  this._drawCommand = undefined;
  this._isTranslucent = false;
  this._styleTranslucent = false;
  this._constantColor = Color.clone(Color.DARKGRAY);
  this._highlightColor = Color.clone(Color.WHITE);
  this._pointSize = 1.0;

  this._rtcCenter = undefined;
  this._quantizedVolumeScale = undefined;
  this._quantizedVolumeOffset = undefined;

  this._styledPoints = undefined;
  this._styleTime = undefined;
  this._styleUsesTime = false;
  this._isQuantized = false;
  this._isOctEncoded16P = false;
  this._isRGB565 = false;
  this._hasColors = false;
  this._hasNormals = false;

  // Draco
  this._decodingState = DecodingState.READY;
  this._dequantizeInShader = true;
  this._isQuantizedDraco = false;
  this._isOctEncodedDraco = false;
  this._quantizedRange = 0.0;
  this._octEncodedRange = 0.0;

  // Use per-point normals to hide back-facing points.
  this.backFaceCulling = false;

  // Whether to enable normal shading
  this.normalShading = true;

  this._opaqueRenderState = undefined;
  this._translucentRenderState = undefined;

  this._mode = undefined;

  this._ready = false;
  this._pointsLength = 0;
  this._geometryByteLength = 0;

  this._pickId = options.pickId;
  this._opaquePass = options.opaquePass ?? Pass.OPAQUE;
  this._cull = options.cull ?? true;

  this.style = undefined;
  this._style = undefined;
  this.styleDirty = false;

  this.modelMatrix = Matrix4.clone(Matrix4.IDENTITY);
  this._modelMatrix = Matrix4.clone(Matrix4.IDENTITY);

  this.time = 0.0; // For styling
  this.shadows = ShadowMode.ENABLED;
  this._boundingSphere = undefined;

  this.clippingPlanes = undefined;
  this.isClipped = false;
  // If defined, use this matrix to position the clipping planes instead of the modelMatrix.
  // This is so that when point clouds are part of a tileset they all get clipped relative
  // to the root tile.
  this.clippingPlanesOriginMatrix = undefined;

  this.attenuation = false;

  // Options for geometric error based attenuation
  this.geometricError = 0.0;
  this.geometricErrorScale = 1.0;
  this.maximumAttenuation = this._pointSize;

  /**
   * The {@link SplitDirection} to apply to this point cloud.
   *
   * @type {SplitDirection}
   * @default {@link SplitDirection.NONE}
   */
  this.splitDirection = options.splitDirection ?? SplitDirection.NONE;

  this._error = undefined;
  initialize(this, options);
}

Object.defineProperties(PointCloud.prototype, {
  pointsLength: {
    get: function () {
      return this._pointsLength;
    },
  },

  geometryByteLength: {
    get: function () {
      return this._geometryByteLength;
    },
  },

  ready: {
    get: function () {
      return this._ready;
    },
  },

  color: {
    get: function () {
      return Color.clone(this._highlightColor);
    },
    set: function (value) {
      this._highlightColor = Color.clone(value, this._highlightColor);
    },
  },

  boundingSphere: {
    get: function () {
      if (defined(this._drawCommand)) {
        return this._drawCommand.boundingVolume;
      }
      return undefined;
    },
    set: function (value) {
      this._boundingSphere = BoundingSphere.clone(value, this._boundingSphere);
    },
  },
});

function initialize(pointCloud, options) {
  const parsedContent = PntsParser.parse(
    options.arrayBuffer,
    options.byteOffset,
  );
  pointCloud._parsedContent = parsedContent;
  pointCloud._rtcCenter = parsedContent.rtcCenter;
  pointCloud._hasNormals = parsedContent.hasNormals;
  pointCloud._hasColors = parsedContent.hasColors;
  pointCloud._isTranslucent = parsedContent.isTranslucent;

  // If points are not batched and there are per-point properties, use the
  // properties as metadata for styling purposes.
  if (!parsedContent.hasBatchIds && defined(parsedContent.batchTableBinary)) {
    parsedContent.styleableProperties =
      Cesium3DTileBatchTable.getBinaryProperties(
        parsedContent.pointsLength,
        parsedContent.batchTableJson,
        parsedContent.batchTableBinary,
      );
  }

  if (defined(parsedContent.draco)) {
    const draco = parsedContent.draco;
    pointCloud._decodingState = DecodingState.NEEDS_DECODE;
    draco.dequantizeInShader = pointCloud._dequantizeInShader;
  }

  const positions = parsedContent.positions;
  if (defined(positions)) {
    pointCloud._isQuantized = positions.isQuantized;
    pointCloud._quantizedVolumeScale = positions.quantizedVolumeScale;
    pointCloud._quantizedVolumeOffset = positions.quantizedVolumeOffset;
    pointCloud._quantizedRange = positions.quantizedRange;
  }

  const normals = parsedContent.normals;
  if (defined(normals)) {
    pointCloud._isOctEncoded16P = normals.octEncoded;
  }

  const colors = parsedContent.colors;
  if (defined(colors)) {
    if (defined(colors.constantColor)) {
      pointCloud._constantColor = Color.clone(
        colors.constantColor,
        pointCloud._constantColor,
      );

      // Constant colors are handled as a uniform rather than a vertex
      // attribute.
      pointCloud._hasColors = false;
    }
    pointCloud._isRGB565 = colors.isRGB565;
  }

  pointCloud._pointsLength = parsedContent.pointsLength;
}

const scratchMin = new Cartesian3();
const scratchMax = new Cartesian3();
const scratchPosition = new Cartesian3();

// Use MersenneTwister directly to avoid interfering with CesiumMath.nextRandomNumber()
// See https://github.com/CesiumGS/cesium/issues/9730
let randomNumberGenerator;
let randomValues;

function getRandomValues(samplesLength) {
  // Use same random values across all runs
  if (!defined(randomValues)) {
    // Use MersenneTwister directly to avoid interfering with CesiumMath.nextRandomNumber()
    // See https://github.com/CesiumGS/cesium/issues/9730
    randomNumberGenerator = new MersenneTwister(0);
    randomValues = new Array(samplesLength);
    for (let i = 0; i < samplesLength; ++i) {
      randomValues[i] = randomNumberGenerator.random();
    }
  }
  return randomValues;
}

function computeApproximateBoundingSphereFromPositions(positions) {
  const maximumSamplesLength = 20;
  const pointsLength = positions.length / 3;
  const samplesLength = Math.min(pointsLength, maximumSamplesLength);
  const randomValues = getRandomValues(maximumSamplesLength);
  const maxValue = Number.MAX_VALUE;
  const minValue = -Number.MAX_VALUE;
  const min = Cartesian3.fromElements(maxValue, maxValue, maxValue, scratchMin);
  const max = Cartesian3.fromElements(minValue, minValue, minValue, scratchMax);
  for (let i = 0; i < samplesLength; ++i) {
    const index = Math.floor(randomValues[i] * pointsLength);
    const position = Cartesian3.unpack(positions, index * 3, scratchPosition);
    Cartesian3.minimumByComponent(min, position, min);
    Cartesian3.maximumByComponent(max, position, max);
  }

  const boundingSphere = BoundingSphere.fromCornerPoints(min, max);
  boundingSphere.radius += CesiumMath.EPSILON2; // To avoid radius of zero
  return boundingSphere;
}

const coordinateComponents = 6;
const styleComponents = 5;
const scratchColor = new Color();
const scratchClippingTransform = new Matrix4();
const scratchNormalTransform = new Matrix4();

function unpackPointCoordinates(pointCloud) {
  const { positions, normals } = pointCloud._parsedContent;
  const coordinates = new Float32Array(
    Math.max(1, pointCloud._pointsLength) * coordinateComponents,
  );
  const scale =
    pointCloud._isQuantized || pointCloud._isQuantizedDraco
      ? Cartesian3.divideByScalar(
          pointCloud._quantizedVolumeScale,
          pointCloud._quantizedRange,
          new Cartesian3(),
        )
      : new Cartesian3(1.0, 1.0, 1.0);
  const position = new Cartesian3();
  const normal = new Cartesian3(1.0, 1.0, 1.0);
  for (let i = 0; i < pointCloud._pointsLength; i++) {
    Cartesian3.unpack(positions.typedArray, i * 3, position);
    Cartesian3.multiplyComponents(position, scale, position);
    if (pointCloud._isOctEncoded16P) {
      AttributeCompression.octDecode(
        normals.typedArray[i * 2],
        normals.typedArray[i * 2 + 1],
        normal,
      );
    } else if (pointCloud._isOctEncodedDraco) {
      AttributeCompression.octDecodeInRange(
        normals.typedArray[i * 2],
        normals.typedArray[i * 2 + 1],
        pointCloud._octEncodedRange,
        normal,
      );
      Cartesian3.fromElements(normal.z, normal.x, normal.y, normal);
    } else if (normals !== undefined) {
      Cartesian3.unpack(normals.typedArray, i * 3, normal);
    }
    const offset = i * coordinateComponents;
    Cartesian3.pack(position, coordinates, offset);
    Cartesian3.pack(normal, coordinates, offset + 3);
  }
  return coordinates;
}

function getPointColor(pointCloud, index, result) {
  if (!pointCloud._hasColors) {
    return Color.clone(pointCloud._constantColor, result);
  }
  const colors = pointCloud._parsedContent.colors.typedArray;
  if (pointCloud._isRGB565) {
    const value = colors[index];
    return Color.fromBytes(
      ((value >> 11) & 31) << 3,
      ((value >> 5) & 63) << 2,
      (value & 31) << 3,
      255,
      result,
    );
  }
  const rgba = pointCloud._isTranslucent;
  const offset = index * (rgba ? 4 : 3);
  return Color.fromBytes(
    colors[offset],
    colors[offset + 1],
    colors[offset + 2],
    rgba ? colors[offset + 3] : 255,
    result,
  );
}

function updatePointStyle(pointCloud) {
  const style = pointCloud._style;
  const coordinates = pointCloud._coordinates;
  const styledPoints = pointCloud._styledPoints;
  const properties = pointCloud._parsedContent.styleableProperties;
  const modelMatrix = pointCloud._drawCommand.modelMatrix;
  const position = new Cartesian3();
  const normal = new Cartesian3();
  const colorVector = new Cartesian4();
  let index = 0;
  const feature = {
    content: { tileset: { timeSinceLoad: pointCloud.time } },
    getPropertyInherited(name) {
      const offset = index * coordinateComponents;
      switch (name) {
        case "POSITION":
          return Cartesian3.unpack(coordinates, offset, position);
        case "POSITION_ABSOLUTE":
          Cartesian3.unpack(coordinates, offset, position);
          return Matrix4.multiplyByPoint(modelMatrix, position, position);
        case "COLOR":
          return colorVector;
        case "NORMAL":
          return Cartesian3.unpack(coordinates, offset + 3, normal);
      }
      const property = properties?.[name];
      if (property === undefined) {
        return undefined;
      }
      const { typedArray, componentCount } = property;
      const start = index * componentCount;
      switch (componentCount) {
        case 1:
          return typedArray[start];
        case 2:
          return Cartesian2.unpack(typedArray, start);
        case 3:
          return Cartesian3.unpack(typedArray, start);
        case 4:
          return Cartesian4.unpack(typedArray, start);
      }
    },
  };

  let translucent = false;
  for (; index < pointCloud._pointsLength; index++) {
    const base = getPointColor(pointCloud, index, scratchColor);
    Cartesian4.fromElements(
      base.red,
      base.green,
      base.blue,
      base.alpha,
      colorVector,
    );
    const color = style?.color?.evaluateColor(feature, scratchColor) ?? base;
    const offset = index * styleComponents;
    Color.pack(color, styledPoints, offset);
    Cartesian4.fromElements(
      color.red,
      color.green,
      color.blue,
      color.alpha,
      colorVector,
    );
    const show = style?.show?.evaluate(feature) ?? true;
    const pointSize = style?.pointSize?.evaluate(feature) ?? -1.0;
    styledPoints[offset + 4] = show ? pointSize : 0.0;
    translucent ||= show && color.alpha > 0.0 && color.alpha < 1.0;
  }
  if (styledPoints.length > 0) {
    pointCloud._styleBuffer.copyFromArrayView(styledPoints);
  }
  pointCloud._styleTranslucent = translucent;
  pointCloud._styleTime = pointCloud.time;
}

function bindPointCloud(pipeline, command, context) {
  const state = context.uniformState;
  const pointCloud = command.owner;
  const values = new Float32Array(104);
  Matrix4.pack(state.modelView, values, 0);
  Matrix4.pack(state.projection, values, 16);
  Matrix4.fromRotationTranslation(
    state.normal,
    Cartesian3.ZERO,
    scratchNormalTransform,
  );
  Matrix4.pack(scratchNormalTransform, values, 32);

  const clipping = pointCloud.isClipped ? pointCloud.clippingPlanes : undefined;
  if (clipping?.texture !== undefined) {
    const origin =
      pointCloud.clippingPlanesOriginMatrix ?? pointCloud._modelMatrix;
    Matrix4.multiply(state.view3D, origin, scratchClippingTransform);
    Matrix4.multiply(
      scratchClippingTransform,
      clipping.modelMatrix,
      scratchClippingTransform,
    );
    Matrix4.inverseTranspose(
      scratchClippingTransform,
      scratchClippingTransform,
    );
    Matrix4.pack(scratchClippingTransform, values, 48);
    Color.pack(clipping.edgeColor, values, 72);
    values[75] = clipping.edgeWidth;
    values[96] = clipping.length;
    values[97] = clipping.unionClippingRegions ? 1.0 : 0.0;
    values[98] =
      (2.0 * state.pixelRatio) /
      (Math.abs(state.projection[0]) * context.drawingBufferWidth);
    values[99] =
      (2.0 * state.pixelRatio) /
      (Math.abs(state.projection[5]) * context.drawingBufferHeight);
  }

  Color.pack(pointCloud._highlightColor, values, 64);
  Color.pack(pointCloud._pickId.color, values, 68);
  Cartesian3.pack(state.lightDirectionEC, values, 76);
  values[79] = pointCloud._hasNormals && pointCloud.normalShading ? 1.0 : 0.0;
  Cartesian3.pack(state.lightColor, values, 80);
  values[83] = pointCloud._hasNormals && pointCloud.backFaceCulling ? 1.0 : 0.0;

  values[84] = 1.0 / state.viewportCartesian4.z;
  values[85] = 1.0 / state.viewportCartesian4.w;
  values[100] = state.viewportCartesian4.x;
  values[101] =
    context.framebufferHeight -
    state.viewportCartesian4.y -
    state.viewportCartesian4.w;
  values[86] = state.splitPosition;
  values[87] = pointCloud.splitDirection;
  values[88] = pointCloud._pointSize;
  values[89] = state.pixelRatio;
  if (pointCloud.attenuation) {
    const frustum = state.frameState.camera.frustum;
    values[88] = pointCloud.maximumAttenuation;
    if (frustum.sseDenominator !== undefined) {
      values[90] =
        (pointCloud.geometricError *
          pointCloud.geometricErrorScale *
          context.drawingBufferHeight) /
        frustum.sseDenominator;
    }
  }

  values[91] = state.frameState.highDynamicRange ? state.gamma : 0.0;
  values[92] = state.currentFrustum.x;
  values[93] = state.farDepthFromNearPlusOne;
  values[94] = state.oneOverLog2FarDepthFromNearPlusOne;
  values[95] = state.frameState.useLogDepth ? 1.0 : 0.0;

  const buffer = Buffer.createUniformBuffer({ context, typedArray: values });
  context.destroyAfterFrame(buffer);
  return [
    context.device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: buffer._getBuffer() } },
        {
          binding: 1,
          resource: (clipping?.texture ?? context.defaultTexture).view,
        },
      ],
    }),
  ];
}

const shaderSource = `${clippingPlanesShader}\n${weightedTranslucency}\n${pointCloudShader}`;

function createResources(pointCloud, context) {
  const coordinates = unpackPointCoordinates(pointCloud);
  pointCloud._coordinates = coordinates;
  pointCloud._styledPoints = new Float32Array(
    pointCloud._pointsLength * styleComponents,
  );
  const coordinateBuffer = Buffer.createVertexBuffer({
    context,
    typedArray: coordinates,
    usage: BufferUsage.STATIC_DRAW,
  });
  const styleBuffer = Buffer.createVertexBuffer({
    context,
    sizeInBytes:
      Math.max(1, pointCloud._pointsLength) *
      styleComponents *
      Float32Array.BYTES_PER_ELEMENT,
    usage: BufferUsage.DYNAMIC_DRAW,
  });
  pointCloud._styleBuffer = styleBuffer;
  pointCloud._geometryByteLength =
    coordinateBuffer.sizeInBytes + styleBuffer.sizeInBytes;

  if (pointCloud._pointsLength === 0) {
    pointCloud._boundingSphere = new BoundingSphere();
  } else if (pointCloud._cull) {
    pointCloud._boundingSphere =
      pointCloud._isQuantized || pointCloud._isQuantizedDraco
        ? BoundingSphere.fromCornerPoints(
            Cartesian3.ZERO,
            pointCloud._quantizedVolumeScale,
          )
        : computeApproximateBoundingSphereFromPositions(
            pointCloud._parsedContent.positions.typedArray,
          );
  }

  const vertexArray = new VertexArray({
    context,
    attributes: [
      {
        index: 0,
        vertexBuffer: coordinateBuffer,
        componentsPerAttribute: 3,
        strideInBytes: coordinateComponents * 4,
        instanceDivisor: 1,
      },
      {
        index: 1,
        vertexBuffer: coordinateBuffer,
        componentsPerAttribute: 3,
        offsetInBytes: 12,
        strideInBytes: coordinateComponents * 4,
        instanceDivisor: 1,
      },
      {
        index: 2,
        vertexBuffer: styleBuffer,
        componentsPerAttribute: 4,
        strideInBytes: styleComponents * 4,
        instanceDivisor: 1,
      },
      {
        index: 3,
        vertexBuffer: styleBuffer,
        componentsPerAttribute: 1,
        offsetInBytes: 16,
        strideInBytes: styleComponents * 4,
        instanceDivisor: 1,
      },
    ],
  });

  const opaque = { depthTest: { enabled: true } };
  const translucent = {
    depthTest: { enabled: true },
    depthMask: false,
    blending: BlendingState.ALPHA_BLEND,
  };
  if (pointCloud._opaquePass === Pass.CESIUM_3D_TILE) {
    opaque.stencilTest = translucent.stencilTest =
      StencilConstants.setCesium3DTileBit();
    opaque.stencilMask = translucent.stencilMask =
      StencilConstants.CESIUM_3D_TILE_MASK;
  }
  pointCloud._opaqueRenderState = RenderState.fromCache(opaque);
  pointCloud._translucentRenderState = RenderState.fromCache(translucent);

  const shaderProgram = ShaderProgram.fromCache({
    context,
    vertexShaderSource: shaderSource,
    fragmentShaderSource: shaderSource,
    vertexShaderEntryPoint: "vertex",
    fragmentShaderEntryPoint: "fragment",
    pickFragmentEntryPoint: "pick",
    oitFragmentEntryPoint: "oit",
    pointCloudQuads: true,
    supportsShadows: true,
    pointShadowCasterSource: `
      @fragment fn castPointShadow(input: PointFragment) -> @location(0) vec4f {
        _ = checkVisibility(input);
        return encodePointShadow(input.positionEC);
      }`,
    shadowReceiverSource: `
      fn shadowedPoint(input: PointFragment) -> PointOutput {
        let output = shadePoint(input);
        let visibility = shadowMultiplier(input.positionEC, normalize(input.normalEC));
        return PointOutput(vec4f(output.color.rgb * visibility, output.color.a), output.depth);
      }
      @fragment fn receiveShadow(input: PointFragment) -> PointOutput {
        return shadowedPoint(input);
      }
      @fragment fn receiveShadowOit(input: PointFragment) -> TranslucencyOutput {
        let output = shadowedPoint(input);
        return encodeTranslucency(output.color, output.depth, input.position.z);
      }`,
    getBindGroups: bindPointCloud,
    bindingKey: "timeDynamicPointCloud",
  });
  pointCloud._drawCommand = new DrawCommand({
    boundingVolume: new BoundingSphere(),
    cull: pointCloud._cull,
    modelMatrix: new Matrix4(),
    primitiveType: PrimitiveType.TRIANGLES,
    vertexArray,
    count: pointCloud._pointsLength === 0 ? 0 : 6,
    instanceCount: pointCloud._pointsLength,
    shaderProgram,
    owner: pointCloud,
    pickId: pointCloud._pickId,
  });
}

function decodeDraco(pointCloud, context) {
  if (pointCloud._decodingState === DecodingState.READY) {
    return false;
  }
  if (pointCloud._decodingState === DecodingState.NEEDS_DECODE) {
    const parsedContent = pointCloud._parsedContent;
    const draco = parsedContent.draco;
    const decodePromise = DracoLoader.decodePointCloud(draco, context);
    if (defined(decodePromise)) {
      pointCloud._decodingState = DecodingState.DECODING;
      decodePromise
        .then(function (result) {
          pointCloud._decodingState = DecodingState.READY;
          const decodedPositions = defined(result.POSITION)
            ? result.POSITION.array
            : undefined;
          const decodedRgb = defined(result.RGB) ? result.RGB.array : undefined;
          const decodedRgba = defined(result.RGBA)
            ? result.RGBA.array
            : undefined;
          const decodedNormals = defined(result.NORMAL)
            ? result.NORMAL.array
            : undefined;
          const decodedBatchIds = defined(result.BATCH_ID)
            ? result.BATCH_ID.array
            : undefined;
          const isQuantizedDraco =
            defined(decodedPositions) &&
            defined(result.POSITION.data.quantization);
          const isOctEncodedDraco =
            defined(decodedNormals) && defined(result.NORMAL.data.quantization);
          if (isQuantizedDraco) {
            // Draco quantization range == quantized volume scale - size in meters of the quantized volume
            // Internal quantized range is the range of values of the quantized data, e.g. 255 for 8-bit, 1023 for 10-bit, etc
            const quantization = result.POSITION.data.quantization;
            const range = quantization.range;
            pointCloud._quantizedVolumeScale = Cartesian3.fromElements(
              range,
              range,
              range,
            );
            pointCloud._quantizedVolumeOffset = Cartesian3.unpack(
              quantization.minValues,
            );
            pointCloud._quantizedRange =
              (1 << quantization.quantizationBits) - 1.0;
            pointCloud._isQuantizedDraco = true;
          }
          if (isOctEncodedDraco) {
            pointCloud._octEncodedRange =
              (1 << result.NORMAL.data.quantization.quantizationBits) - 1.0;
            pointCloud._isOctEncodedDraco = true;
          }
          let styleableProperties = parsedContent.styleableProperties;
          const batchTableProperties = draco.batchTableProperties;
          for (const name in batchTableProperties) {
            if (batchTableProperties.hasOwnProperty(name)) {
              const property = result[name];
              if (!defined(styleableProperties)) {
                styleableProperties = {};
              }
              styleableProperties[name] = {
                typedArray: property.array,
                componentCount: property.data.componentsPerAttribute,
              };
            }
          }

          if (defined(decodedPositions)) {
            parsedContent.positions = {
              typedArray: decodedPositions,
            };
          }

          const decodedColors = decodedRgba ?? decodedRgb;
          if (defined(decodedColors)) {
            parsedContent.colors = {
              typedArray: decodedColors,
            };
          }

          if (defined(decodedNormals)) {
            parsedContent.normals = {
              typedArray: decodedNormals,
            };
          }

          if (defined(decodedBatchIds)) {
            parsedContent.batchIds = {
              typedArray: decodedBatchIds,
            };
          }

          parsedContent.styleableProperties = styleableProperties;
        })
        .catch(function (error) {
          pointCloud._decodingState = DecodingState.FAILED;
          pointCloud._error = error;
        });
    }
  }
  return true;
}

const scratchComputedTranslation = new Cartesian4();
const scratchScale = new Cartesian3();

PointCloud.prototype.update = function (frameState) {
  const context = frameState.context;

  if (defined(this._error)) {
    const error = this._error;
    this._error = undefined;
    throw error;
  }

  const decoding = decodeDraco(this, context);
  if (decoding) {
    return;
  }

  let styleDirty = this.styleDirty;
  let modelMatrixDirty = !Matrix4.equals(this._modelMatrix, this.modelMatrix);

  if (this._mode !== frameState.mode) {
    this._mode = frameState.mode;
    modelMatrixDirty = true;
  }

  if (!defined(this._drawCommand)) {
    createResources(this, context);
    modelMatrixDirty = true;
    styleDirty = true;
  }

  if (modelMatrixDirty) {
    Matrix4.clone(this.modelMatrix, this._modelMatrix);
    const modelMatrix = this._drawCommand.modelMatrix;
    Matrix4.clone(this._modelMatrix, modelMatrix);

    if (defined(this._rtcCenter)) {
      Matrix4.multiplyByTranslation(modelMatrix, this._rtcCenter, modelMatrix);
    }
    if (defined(this._quantizedVolumeOffset)) {
      Matrix4.multiplyByTranslation(
        modelMatrix,
        this._quantizedVolumeOffset,
        modelMatrix,
      );
    }

    if (frameState.mode !== SceneMode.SCENE3D) {
      const projection = frameState.mapProjection;
      const translation = Matrix4.getColumn(
        modelMatrix,
        3,
        scratchComputedTranslation,
      );
      if (!Cartesian4.equals(translation, Cartesian4.UNIT_W)) {
        FixedFrameTransforms.basisTo2D(projection, modelMatrix, modelMatrix);
      }
    }

    const boundingSphere = this._drawCommand.boundingVolume;
    BoundingSphere.clone(this._boundingSphere, boundingSphere);

    if (this._cull) {
      const center = boundingSphere.center;
      Matrix4.multiplyByPoint(modelMatrix, center, center);
      const scale = Matrix4.getScale(modelMatrix, scratchScale);
      boundingSphere.radius *= Cartesian3.maximumComponent(scale);
    }
  }

  styleDirty ||= this._style !== this.style;
  if (styleDirty) {
    this._style = this.style;
    this._styleUsesTime = JSON.stringify(this.style?.style ?? {}).includes(
      "tiles3d_tileset_time",
    );
  }
  if (
    styleDirty ||
    this._styleTime === undefined ||
    (this._styleUsesTime && this._styleTime !== this.time) ||
    (modelMatrixDirty && this._style !== undefined)
  ) {
    updatePointStyle(this);
    this.styleDirty = false;
  }
  this._ready = true;

  this._drawCommand.castShadows = ShadowMode.castShadows(this.shadows);
  this._drawCommand.receiveShadows = ShadowMode.receiveShadows(this.shadows);

  // Update the render state
  const isTranslucent =
    this._highlightColor.alpha < 1.0 || this._styleTranslucent;
  this._drawCommand.renderState = isTranslucent
    ? this._translucentRenderState
    : this._opaqueRenderState;
  this._drawCommand.pass = isTranslucent ? Pass.TRANSLUCENT : this._opaquePass;

  const commandList = frameState.commandList;

  const passes = frameState.passes;
  if (this._pointsLength > 0 && (passes.render || passes.pick)) {
    commandList.push(this._drawCommand);
  }
};

PointCloud.prototype.isDestroyed = function () {
  return false;
};

PointCloud.prototype.destroy = function () {
  const command = this._drawCommand;
  if (defined(command)) {
    command.vertexArray = command.vertexArray && command.vertexArray.destroy();
    command.shaderProgram =
      command.shaderProgram && command.shaderProgram.destroy();
  }
  return destroyObject(this);
};
export default PointCloud;
