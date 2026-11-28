// @ts-check

import { defined, destroyObject } from "@cesium/core";
import TerrainQuantization from "../Core/TerrainQuantization.js";
import createGlobeSurfaceShaderProgram from "./GlobeSurfaceShaderProgram.js";

/** @import ClippingPlaneCollection from "./ClippingPlaneCollection.js"; */
/** @import ClippingPolygonCollection from "./ClippingPolygonCollection.js"; */
/** @import Context from "../Renderer/Context.js"; */
/** @import FrameState from "./FrameState.js"; */
/** @import GlobeSurfaceTile from "./GlobeSurfaceTile.js"; */
/** @import ShaderProgram from "../Renderer/ShaderProgram.js"; */

/**
 * @ignore
 */
class GlobeSurfaceShader {
  /**
   * @param {number} numberOfDayTextures
   * @param {number} flags
   * @param {*} material
   * @param {ShaderProgram} shaderProgram
   * @param {number} clippingShaderState
   * @param {number} clippingPolygonShaderState
   */
  constructor(
    numberOfDayTextures,
    flags,
    material,
    shaderProgram,
    clippingShaderState,
    clippingPolygonShaderState,
  ) {
    /** @type {number} */
    this.numberOfDayTextures = numberOfDayTextures;
    this.flags = flags;
    this.material = material;
    /** @type {ShaderProgram} */
    this.shaderProgram = shaderProgram;
    this.clippingShaderState = clippingShaderState;
    this.clippingPolygonShaderState = clippingPolygonShaderState;
  }
}

/**
 * @typedef {object} GlobeSurfaceShaderSetOptions
 * @property {FrameState} [frameState]
 * @property {GlobeSurfaceTile} [surfaceTile]
 * @property {number} [numberOfDayTextures]
 * @property {boolean} [applyBrightness]
 * @property {boolean} [applyContrast]
 * @property {boolean} [applyHue]
 * @property {boolean} [applySaturation]
 * @property {boolean} [applyGamma]
 * @property {boolean} [applyAlpha]
 * @property {boolean} [applyDayNightAlpha]
 * @property {boolean} [applySplit]
 * @property {boolean} [hasWaterMask]
 * @property {boolean} [showReflectiveOcean]
 * @property {boolean} [showOceanWaves]
 * @property {boolean} [enableLighting]
 * @property {boolean} [dynamicAtmosphereLighting]
 * @property {boolean} [dynamicAtmosphereLightingFromSun]
 * @property {boolean} [showGroundAtmosphere]
 * @property {boolean} [perFragmentGroundAtmosphere]
 * @property {boolean} [hasVertexNormals]
 * @property {boolean} [useWebMercatorProjection]
 * @property {boolean} [enableFog]
 * @property {boolean} [enableClippingPlanes]
 * @property {ClippingPlaneCollection} [clippingPlanes]
 * @property {boolean} [enableClippingPolygons]
 * @property {ClippingPolygonCollection} [clippingPolygons]
 * @property {boolean} [clippedByBoundaries]
 * @property {boolean} [hasImageryLayerCutout]
 * @property {boolean} [colorCorrect]
 * @property {boolean} [highlightFillTile]
 * @property {boolean} [colorToAlpha]
 * @property {boolean} [hasGeodeticSurfaceNormals]
 * @property {boolean} [hasExaggeration]
 * @property {boolean} [showUndergroundColor]
 * @property {boolean} [translucent]
 * @property {boolean} [vectorAntialias]
 * @property {boolean} [applyVectors] Whether to composite the tile's draped vectors in this pass.
 * @property {boolean} [applyMaterial] Whether to composite the material in this pass.
 * @private
 */

/**
 * Manages the shaders used to shade the surface of a {@link Globe}.
 *
 * @private
 */
class GlobeSurfaceShaderSet {
  constructor() {
    /** @type {GlobeSurfaceShader[][]} */
    this._shadersByTexturesFlags = [];

    this.material = undefined;
  }

  /** @param {GlobeSurfaceShaderSetOptions} options */
  getShaderProgram(options) {
    const frameState = options.frameState;
    const surfaceTile = options.surfaceTile;
    const numberOfDayTextures = options.numberOfDayTextures;
    const applyBrightness = options.applyBrightness;
    const applyContrast = options.applyContrast;
    const applyHue = options.applyHue;
    const applySaturation = options.applySaturation;
    const applyGamma = options.applyGamma;
    const applyAlpha = options.applyAlpha;
    const applyDayNightAlpha = options.applyDayNightAlpha;
    const applySplit = options.applySplit;
    const hasWaterMask = options.hasWaterMask;
    const showReflectiveOcean = options.showReflectiveOcean;
    const showOceanWaves = options.showOceanWaves;
    const enableLighting = options.enableLighting;
    const dynamicAtmosphereLighting = options.dynamicAtmosphereLighting;
    const dynamicAtmosphereLightingFromSun =
      options.dynamicAtmosphereLightingFromSun;
    const showGroundAtmosphere = options.showGroundAtmosphere;
    const perFragmentGroundAtmosphere = options.perFragmentGroundAtmosphere;
    const hasVertexNormals = options.hasVertexNormals;
    const useWebMercatorProjection = options.useWebMercatorProjection;
    const enableFog = options.enableFog;
    const enableClippingPlanes = options.enableClippingPlanes;
    const clippingPlanes = options.clippingPlanes;
    const enableClippingPolygons = options.enableClippingPolygons;
    const clippingPolygons = options.clippingPolygons;
    const clippedByBoundaries = options.clippedByBoundaries;
    const hasImageryLayerCutout = options.hasImageryLayerCutout;
    const colorCorrect = options.colorCorrect;
    const highlightFillTile = options.highlightFillTile;
    const colorToAlpha = options.colorToAlpha;
    const hasGeodeticSurfaceNormals = options.hasGeodeticSurfaceNormals;
    const hasExaggeration = options.hasExaggeration;
    const showUndergroundColor = options.showUndergroundColor;
    const translucent = options.translucent;
    const material = options.applyMaterial ? this.material : undefined;
    const vectorData = surfaceTile.vectorData;
    const hasVectorLayer = options.applyVectors && vectorData?.show;
    const hasVectorPolylines = hasVectorLayer && vectorData.hasPolylines;
    const hasVectorPolygons = hasVectorLayer && vectorData.hasPolygons;
    const vectorAntialias = hasVectorLayer && options.vectorAntialias;
    const vectorWidthInMeters = hasVectorPolylines && vectorData.hasMeterWidths;
    const vectorMixedWidthUnits =
      vectorWidthInMeters && vectorData.hasPixelWidths;

    let quantization = 0;

    const mesh = surfaceTile.renderedMesh;
    const terrainEncoding = mesh.encoding;
    const quantizationMode = terrainEncoding.quantization;
    if (quantizationMode === TerrainQuantization.BITS12) {
      quantization = 1;
    }

    let cartographicLimitRectangleFlag = 0;
    if (clippedByBoundaries) {
      cartographicLimitRectangleFlag = 1;
    }

    let imageryCutoutFlag = 0;
    if (hasImageryLayerCutout) {
      imageryCutoutFlag = 1;
    }

    const sceneMode = frameState.mode;
    // Bitwise OR uses 32-bit integers; bits 0-31 are packed below.
    // Flags beyond bit 31 use arithmetic to avoid silent wrap-around
    // (x << 32 === x << 0 in JavaScript).
    const flags =
      ((sceneMode |
        (+applyBrightness << 2) |
        (+applyContrast << 3) |
        (+applyHue << 4) |
        (+applySaturation << 5) |
        (+applyGamma << 6) |
        (+applyAlpha << 7) |
        (+hasWaterMask << 8) |
        (+showReflectiveOcean << 9) |
        (+showOceanWaves << 10) |
        (+enableLighting << 11) |
        (+dynamicAtmosphereLighting << 12) |
        (+dynamicAtmosphereLightingFromSun << 13) |
        (+showGroundAtmosphere << 14) |
        (+perFragmentGroundAtmosphere << 15) |
        (+hasVertexNormals << 16) |
        (+useWebMercatorProjection << 17) |
        (+enableFog << 18) |
        (quantization << 19) |
        (+applySplit << 20) |
        (+enableClippingPlanes << 21) |
        (+enableClippingPolygons << 22) |
        (cartographicLimitRectangleFlag << 23) |
        (imageryCutoutFlag << 24) |
        (+colorCorrect << 25) |
        (+highlightFillTile << 26) |
        (+colorToAlpha << 27) |
        (+hasGeodeticSurfaceNormals << 28) |
        (+hasExaggeration << 29) |
        (+showUndergroundColor << 30) |
        (+translucent << 31)) >>>
        0) +
      (applyDayNightAlpha ? 0x100000000 : 0) +
      (hasVectorLayer ? 0x200000000 : 0) +
      (hasVectorPolylines ? 0x400000000 : 0) +
      (hasVectorPolygons ? 0x800000000 : 0) +
      (vectorAntialias ? 0x1000000000 : 0) +
      (vectorWidthInMeters ? 0x2000000000 : 0) +
      (vectorMixedWidthUnits ? 0x4000000000 : 0) +
      (material !== undefined ? 0x8000000000 : 0);

    let currentClippingShaderState = 0;
    // @ts-expect-error Missing types.
    if (defined(clippingPlanes) && clippingPlanes.length > 0) {
      currentClippingShaderState = enableClippingPlanes
        ? // @ts-expect-error Missing types.
          clippingPlanes.clippingPlanesState
        : 0;
    }

    let currentClippingPolygonsShaderState = 0;
    // @ts-expect-error Missing types.
    if (defined(clippingPolygons) && clippingPolygons.length > 0) {
      currentClippingPolygonsShaderState = enableClippingPolygons
        ? // @ts-expect-error Missing types.
          clippingPolygons.clippingPolygonsState
        : 0;
    }

    let surfaceShader = surfaceTile.surfaceShader;
    if (
      defined(surfaceShader) &&
      surfaceShader.numberOfDayTextures === numberOfDayTextures &&
      surfaceShader.flags === flags &&
      surfaceShader.material === material &&
      surfaceShader.clippingShaderState === currentClippingShaderState &&
      surfaceShader.clippingPolygonShaderState ===
        currentClippingPolygonsShaderState
    ) {
      return surfaceShader.shaderProgram;
    }

    // New tile, or tile changed number of textures, flags, or clipping planes
    let shadersByFlags = this._shadersByTexturesFlags[numberOfDayTextures];
    if (!defined(shadersByFlags)) {
      shadersByFlags = this._shadersByTexturesFlags[numberOfDayTextures] = [];
    }

    surfaceShader = shadersByFlags[flags];
    if (
      !defined(surfaceShader) ||
      surfaceShader.material !== material ||
      surfaceShader.clippingShaderState !== currentClippingShaderState ||
      surfaceShader.clippingPolygonShaderState !==
        currentClippingPolygonsShaderState
    ) {
      const shader = createGlobeSurfaceShaderProgram(options, material);

      surfaceShader = shadersByFlags[flags] = new GlobeSurfaceShader(
        numberOfDayTextures,
        flags,
        material,
        shader,
        currentClippingShaderState,
        currentClippingPolygonsShaderState,
      );
    }

    surfaceTile.surfaceShader = surfaceShader;
    return surfaceShader.shaderProgram;
  }

  destroy() {
    let flags;
    let shader;

    const shadersByTexturesFlags = this._shadersByTexturesFlags;
    for (const textureCount in shadersByTexturesFlags) {
      if (shadersByTexturesFlags.hasOwnProperty(textureCount)) {
        const shadersByFlags = shadersByTexturesFlags[textureCount];
        if (!defined(shadersByFlags)) {
          continue;
        }

        for (flags in shadersByFlags) {
          if (shadersByFlags.hasOwnProperty(flags)) {
            shader = shadersByFlags[flags];
            if (defined(shader)) {
              shader.shaderProgram.destroy();
            }
          }
        }
      }
    }

    return destroyObject(this);
  }
}

export default GlobeSurfaceShaderSet;
