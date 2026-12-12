import {
  Cartesian2,
  Cartesian3,
  Cartesian4,
  Color,
  Matrix4,
} from "@cesium/core";
import TerrainQuantization from "../Core/TerrainQuantization.js";
import ShaderProgram from "../Renderer/ShaderProgram.js";
import atmosphereCommon from "../Shaders/WebGPU/AtmosphereCommon.js";
import shaderMath from "../Shaders/WebGPU/ShaderMath.js";
import clippingPlanesShader from "../Shaders/WebGPU/ClippingPlanes.js";
import globeDrapedVectorPick from "../Shaders/WebGPU/GlobeDrapedVectorPick.js";
import globeSurfaceSource from "../Shaders/WebGPU/GlobeSurface.js";
import globeWater from "../Shaders/WebGPU/GlobeWater.js";
import imageryLayer from "../Shaders/WebGPU/ImageryLayer.js";
import oceanWaves from "../Shaders/WebGPU/OceanWaves.js";
import waterNoise from "../Shaders/WebGPU/WaterNoise.js";
import vectorClipping from "../Shaders/WebGPU/VectorClipping.js";
import vectorGrid from "../Shaders/WebGPU/VectorGrid.js";

import createDrapedVectorShader from "./DrapedVectorShader.js";
import createGlobeMaterial from "./GlobeMaterial.js";
import Material from "./Material.js";

const baseUniformFloats = 224;
const layerUniformFloats = 28;

function terrainInput(encoding) {
  const { hasWebMercatorT, hasVertexNormals, hasGeodeticSurfaceNormals } =
    encoding;
  const attributes = [];
  let decode;
  let webMercatorT;
  let encodedNormal;
  if (encoding.quantization === TerrainQuantization.BITS12) {
    const components = hasWebMercatorT || hasVertexNormals ? 4 : 3;
    attributes.push(`@location(0) compressed: vec${components}f,`);
    decode = /* wgsl */ `
      let xy = decompress(input.compressed.x);
      let zh = decompress(input.compressed.y);
      let uv = decompress(input.compressed.z);
      var height = mix(uniforms.geometry.x, uniforms.geometry.y, zh.y);
      var position = (uniforms.scaleAndBias * vec4f(xy, zh.x, 1.0)).xyz;
    `;
    webMercatorT = hasWebMercatorT
      ? "decompress(input.compressed.w).x"
      : "uv.y";
    if (hasVertexNormals) {
      if (hasWebMercatorT) {
        attributes.push("@location(1) encodedNormal: f32,");
      }
      encodedNormal = hasWebMercatorT
        ? "input.encodedNormal"
        : "input.compressed.w";
    }
  } else {
    const components = 2 + Number(hasWebMercatorT) + Number(hasVertexNormals);
    attributes.push(
      "@location(0) positionAndHeight: vec4f,",
      `@location(1) uvAndNormal: vec${components}f,`,
    );
    decode = /* wgsl */ `
      var position = input.positionAndHeight.xyz;
      var height = input.positionAndHeight.w;
      let uv = input.uvAndNormal.xy;
    `;
    webMercatorT = hasWebMercatorT ? "input.uvAndNormal.z" : "uv.y";
    if (hasVertexNormals) {
      encodedNormal = hasWebMercatorT
        ? "input.uvAndNormal.w"
        : "input.uvAndNormal.z";
    }
  }
  if (hasGeodeticSurfaceNormals) {
    attributes.push("@location(2) geodeticNormal: vec3f,");
    decode += /* wgsl */ `
      let relativeHeight = uniforms.exaggeration.y;
      let newHeight = max(
        (height - relativeHeight) * uniforms.exaggeration.x + relativeHeight,
        -uniforms.exaggeration.z,
      );
      position += input.geodeticNormal * (newHeight - height);
      height = newHeight;
    `;
  }
  return {
    attributes: attributes.join("\n  "),
    decode: `${decode}\n  let webMercatorT = ${webMercatorT};`,
    normal:
      encodedNormal === undefined
        ? "normalize(worldPosition * uniforms.inverseRadii.xyz)"
        : `octDecodePacked(u32(${encodedNormal}))`,
  };
}

function createVectorLayer(count, options, usesWaterMask) {
  const { vectorData } = options.surfaceTile;
  const hasPolygons = options.applyVectors && vectorData?.hasPolygons;
  const hasPolylines = options.applyVectors && vectorData?.hasPolylines;
  const hasVectors = hasPolygons || hasPolylines;
  const clipping = options.enableClippingPolygons;
  const textures = [];
  let binding =
    2 * count +
    1 +
    Number(Boolean(options.enableClippingPlanes)) +
    (usesWaterMask ? 2 : 0) +
    (options.showOceanWaves ? 2 : 0);
  function addTexture(name, uniform, pass) {
    textures.push({ name, uniform, binding: binding++, pass });
  }
  if (clipping) {
    addTexture("clippingEdges", "u_clippingEdgeTexture", "all");
    addTexture(
      "clippingIndices",
      "u_clippingEdgePrimitiveIndicesTexture",
      "all",
    );
    addTexture("clippingGrid", "u_clippingGridCellIndicesTexture", "all");
  }
  const sources = [];
  if (clipping || hasVectors) {
    sources.push(vectorGrid);
  }
  if (clipping) {
    sources.push(vectorClipping);
  }
  if (hasVectors) {
    const vector = createDrapedVectorShader(hasPolygons, hasPolylines, binding);
    sources.push(vector.source, globeDrapedVectorPick);
    textures.push(
      ...vector.entries.map((entry) => ({
        ...entry,
        pass: entry.pickOnly ? "pick" : "surface",
      })),
    );
  }
  const nextBinding = (textures.at(-1)?.binding ?? binding - 1) + 1;
  return { textures, sources, clipping, hasVectors, hasPolylines, nextBinding };
}

function createSource(
  encoding,
  count,
  options,
  vectors,
  material,
  usesWaterMask,
) {
  const { enableClippingPlanes, showReflectiveOcean, showOceanWaves } = options;
  const { attributes, decode, normal } = terrainInput(encoding);
  const bindings = [];
  const layers = [];
  const adjustsImagery =
    options.applyBrightness ||
    options.applyContrast ||
    options.applyHue ||
    options.applySaturation ||
    options.applySplit ||
    options.hasImageryLayerCutout ||
    options.colorToAlpha;
  // As in GlobeFS, the center of a partially covered MSAA pixel can lie
  // outside a tile. Clamp the interpolated coordinates before layer tests,
  // while keeping the individual layer and cutout rectangles unchanged.
  if (count > 0) {
    layers.push("let tileUV = saturate(input.uv);");
  }
  const sampleLayer = adjustsImagery
    ? "sampleImageryLayer"
    : "sampleUnadjustedImageryLayer";
  const splitArguments = adjustsImagery
    ? "input.position.x, uniforms.imagery.x,"
    : "";
  for (let i = 0; i < count; i++) {
    bindings.push(
      `@group(0) @binding(${2 * i + 1}) var image${i}: texture_2d<f32>;`,
      `@group(0) @binding(${2 * i + 2}) var sampler${i}: sampler;`,
    );
    const dayNight = `uniforms.layers[${i}].dayNightAlpha`;
    layers.push(
      `color = ${sampleLayer}(
         color, image${i}, sampler${i}, uniforms.layers[${i}], tileUV,
         ${splitArguments}
         select(1.0, mix(${dayNight}.x, ${dayNight}.y, nightBlend), usesDayNightLighting),
       );`,
    );
  }

  if (enableClippingPlanes) {
    bindings.push(
      `@group(0) @binding(${2 * count + 1}) var clippingPlanes: texture_2d<f32>;`,
    );
  }
  const waterBinding = 2 * count + 1 + Number(Boolean(enableClippingPlanes));
  let water = "";
  if (usesWaterMask) {
    bindings.push(
      `@group(0) @binding(${waterBinding}) var waterMask: texture_2d<f32>;`,
      `@group(0) @binding(${waterBinding + 1}) var waterMaskSampler: sampler;`,
    );
  }
  if (showReflectiveOcean) {
    if (showOceanWaves) {
      bindings.push(
        `@group(0) @binding(${waterBinding + 2}) var oceanNormalMap: texture_2d<f32>;`,
        `@group(0) @binding(${waterBinding + 3}) var oceanNormalSampler: sampler;`,
      );
    }
    water = globeWater.replace(
      "OCEAN_WAVE_SAMPLE",
      showOceanWaves
        ? "let tangentNormal = oceanWaves(worldNormal, distance, waveIntensity);"
        : "let tangentNormal = vec3f(0.0, 0.0, 1.0);",
    );
    if (showOceanWaves) {
      water += `\n${waterNoise}\n${oceanWaves}`;
    }
  }
  for (const { name, binding } of vectors.textures) {
    bindings.push(
      `@group(0) @binding(${binding}) var ${name}: texture_2d<f32>;`,
    );
  }

  return `${shaderMath}\n${atmosphereCommon}\n${imageryLayer}\n${globeSurfaceSource}`
    .replace("LAYER_CAPACITY", Math.max(1, count))
    .replace("TERRAIN_ATTRIBUTES", attributes)
    .replace("TERRAIN_DECODE", decode)
    .replace("TERRAIN_NORMAL", normal)
    .replace(
      "CLIPPING_PLANES_FUNCTION",
      enableClippingPlanes ? clippingPlanesShader : "",
    )
    .replace(
      "CLIP_DISTANCE",
      enableClippingPlanes
        ? `return clipAgainstPlanes(
             clippingPlanes, uniforms.clippingMatrix,
             u32(uniforms.clippingParameters.x), uniforms.clippingParameters.y != 0.0, positionEC,
           );`
        : "return 0.0;",
    )
    .replace("GLOBE_WATER_FUNCTION", water)
    .replace(
      "SURFACE_WATER_MASK",
      usesWaterMask
        ? "let maskUv = uv * uniforms.waterMaskTransform.zw + uniforms.waterMaskTransform.xy; return textureSample(waterMask, waterMaskSampler, maskUv).r;"
        : "return 0.0;",
    )
    .replace("GLOBE_MATERIAL_FUNCTIONS", material?.source ?? "")
    .replace(
      "SHADE_GLOBE_MATERIAL",
      material === undefined
        ? ""
        : `let overlay = ${material.shade};
           let overlayRgb = select(overlay.rgb, pow(max(overlay.rgb, vec3f(0.0)), vec3f(uniforms.nightFade.w)), uniforms.atmosphereModes.y != 0.0);
           color = vec4f(mix(color.rgb, overlayRgb, overlay.a), overlay.a + color.a * (1.0 - overlay.a));`,
    )
    .replace(
      "SHADE_OCEAN",
      showReflectiveOcean ? "color = shadeOcean(input, color, fade);" : "",
    )
    .replace(
      "CLIP_POLYGON_BODY",
      vectors.clipping
        ? `let inside = insideClippingPolygon(uv, clippingEdges, clippingIndices, clippingGrid);
           if inside != (uniforms.vectorOptions.z != 0.0) { discard; }`
        : "",
    )
    .replace(
      "SHADE_DRAPED_VECTORS",
      vectors.hasVectors
        ? "color = drapeVectorLayer(input.uv.xy, input.positionEC, color).color;"
        : "",
    )
    .replace("IMAGERY_BINDINGS", bindings.join("\n"))
    .replace("IMAGERY_LAYERS", layers.join("\n  "))
    .concat("\n", vectors.sources.join("\n"));
}

function packTileTranslation(matrix, center, values, offset) {
  const { x, y, z } = center;
  for (let row = 0; row < 4; row++) {
    values[offset + row] =
      matrix[row] * x +
      matrix[4 + row] * y +
      matrix[8 + row] * z +
      matrix[12 + row];
  }
}

function packImagery(properties, count, values, defaultGamma) {
  const {
    dayTextureTranslationAndScale: translation,
    dayTextureTexCoordsRectangle: rectangles,
    dayTextureAlpha: alpha,
    dayTextureBrightness: brightness,
    dayTextureContrast: contrast,
    dayTextureSaturation: saturation,
    dayTextureUseWebMercatorT: webMercator,
    dayTextureHue: hue,
    dayTextureOneOverGamma: gamma,
    dayTextureSplit: split,
    dayTextureCutoutRectangles: cutout,
    colorsToAlpha: colorToAlpha,
    dayTextureDayAlpha: dayAlpha,
    dayTextureNightAlpha: nightAlpha,
  } = properties;
  for (let i = 0; i < count; i++) {
    const offset = baseUniformFloats + i * layerUniformFloats;
    Cartesian4.pack(translation[i], values, offset);
    Cartesian4.pack(rectangles[i], values, offset + 4);
    values[offset + 8] = alpha[i];
    values[offset + 9] = brightness[i];
    values[offset + 10] = contrast[i];
    values[offset + 11] = saturation[i];
    values[offset + 12] = webMercator[i] ? 1 : 0;
    values[offset + 13] = hue[i];
    values[offset + 14] = defaultGamma ?? gamma[i];
    values[offset + 15] = split[i];
    Cartesian4.pack(cutout[i] ?? Cartesian4.ZERO, values, offset + 16);
    Cartesian4.pack(colorToAlpha[i] ?? Cartesian4.ZERO, values, offset + 20);
    values[offset + 24] = dayAlpha[i];
    values[offset + 25] = nightAlpha[i];
  }
}

function createBindings(
  encoding,
  count,
  options,
  vectors,
  material,
  usesWaterMask,
) {
  const {
    frameState,
    useWebMercatorProjection,
    clippedByBoundaries,
    enableLighting,
    hasVertexNormals,
    enableClippingPlanes,
    clippingPlanes,
    showGroundAtmosphere,
    perFragmentGroundAtmosphere,
    enableFog,
    dynamicAtmosphereLighting,
    dynamicAtmosphereLightingFromSun,
    colorCorrect,
    showUndergroundColor,
    showReflectiveOcean,
    showOceanWaves,
    clippingPolygons,
    vectorAntialias,
    highlightFillTile,
  } = options;
  const values = new Float32Array(
    baseUniformFloats + Math.max(1, count) * layerUniformFloats,
  );
  const usesQuantizedTerrain =
    encoding.quantization === TerrainQuantization.BITS12;
  const usesAtmosphere = enableFog || showGroundAtmosphere;
  let packedDrawRevision;
  values[93] = clippedByBoundaries ? 1 : 0;
  values[95] = useWebMercatorProjection ? 1 : 0;
  values[124] = enableLighting ? 1.0 : 0.0;
  values[125] = hasVertexNormals ? 1.0 : 0.0;
  values[178] = enableFog ? 1.0 : 0.0;
  values[179] = showGroundAtmosphere ? 1.0 : 0.0;
  values[183] = enableLighting && dynamicAtmosphereLighting ? 1.0 : 0.0;
  values[184] = perFragmentGroundAtmosphere ? 1.0 : 0.0;

  return (pipeline, command, context) => {
    const uniformMap = command.uniformMap;
    const properties = uniformMap.properties;
    const state = context.uniformState;
    const viewProjection = state.viewProjection;
    const view = state.view;

    // Every tile in a viewport and frustum uses the same camera and lighting.
    // The uniform upload copies the packed bytes before the next tile draw.
    const revision = state._drawUniformRevision;
    if (packedDrawRevision !== revision) {
      packedDrawRevision = revision;
      Matrix4.pack(viewProjection, values, 0);
      Matrix4.pack(view, values, 32);
      Matrix4.pack(viewProjection, values, 48);
      values[84] = state.currentFrustum.x;
      values[85] = state.farDepthFromNearPlusOne;
      values[86] = state.oneOverLog2FarDepthFromNearPlusOne;
      const ellipsoid = frameState.mapProjection.ellipsoid;
      const cameraPosition = frameState.camera.positionWC;
      values[90] = ellipsoid.minimumRadius;
      values[91] = state.pixelRatio;
      Matrix4.pack(view, values, 100);
      if (enableLighting || material !== undefined) {
        Cartesian3.pack(state.lightDirectionEC, values, 116);
        Cartesian3.pack(state.lightColor, values, 120);
      }
      values[130] = Cartesian3.magnitude(cameraPosition);
      Cartesian3.pack(ellipsoid.oneOverRadiiSquared, values, 132);
      Cartesian3.pack(cameraPosition, values, 164);
      if (usesAtmosphere || material !== undefined) {
        Cartesian3.pack(
          dynamicAtmosphereLightingFromSun
            ? state.sunDirectionWC
            : state.lightDirectionWC,
          values,
          180,
        );
      }
      values[186] = state.fogVisualDensityScalar;
      values[190] = state.fogDensity;
      values[191] = state.gamma;
    }
    // The per-tile origin changes only the translation column. Use the
    // original double-precision matrices when computing it.
    packTileTranslation(viewProjection, properties.rtc, values, 12);
    if (usesQuantizedTerrain) {
      Matrix4.pack(uniformMap.u_scaleAndBias(), values, 16);
    }
    packTileTranslation(view, properties.rtc, values, 44);
    Cartesian4.pack(uniformMap.u_initialColor(), values, 64);
    Cartesian4.pack(uniformMap.u_tileRectangle(), values, 68);
    Cartesian3.pack(uniformMap.u_center3D(), values, 72);
    Cartesian2.pack(uniformMap.u_southAndNorthLatitude(), values, 76);
    Cartesian2.pack(uniformMap.u_southMercatorYAndOneOverHeight(), values, 78);
    Cartesian2.pack(uniformMap.u_minMaxHeight(), values, 80);
    values[82] = frameState.morphTime;
    values[83] = frameState.mode;
    values[87] = frameState.useLogDepth ? 1 : 0;
    Cartesian2.pack(
      uniformMap.u_verticalExaggerationAndRelativeHeight(),
      values,
      88,
    );
    values[92] = state.splitPosition ?? 0;
    if (clippedByBoundaries) {
      Cartesian4.pack(
        properties.localizedCartographicLimitRectangle,
        values,
        96,
      );
    }
    values[126] = uniformMap.u_lambertDiffuseMultiplier();
    values[127] = uniformMap.u_vertexShadowDarkness();
    Cartesian2.pack(uniformMap.u_lightingFadeDistance(), values, 128);
    if (enableClippingPlanes) {
      Matrix4.pack(uniformMap.u_clippingPlanesMatrix(), values, 136);
      Color.pack(uniformMap.u_clippingPlanesEdgeStyle(), values, 152);
      values[156] = clippingPlanes.length;
      values[157] = clippingPlanes.unionClippingRegions ? 1.0 : 0.0;
      values[158] =
        (2.0 * state.pixelRatio) /
        (Math.abs(state.projection[0]) * context.drawingBufferWidth);
      values[159] =
        (2.0 * state.pixelRatio) /
        (Math.abs(state.projection[5]) * context.drawingBufferHeight);
      values[160] = state.projection[15] === 1.0 ? 1.0 : 0.0;
    }
    if (usesAtmosphere) {
      Cartesian3.pack(
        uniformMap.u_atmosphereRayleighCoefficient(),
        values,
        168,
      );
      values[171] = uniformMap.u_atmosphereRayleighScaleHeight();
      Cartesian3.pack(uniformMap.u_atmosphereMieCoefficient(), values, 172);
      values[175] = uniformMap.u_atmosphereMieScaleHeight();
      values[176] = uniformMap.u_atmosphereLightIntensity();
      values[177] = uniformMap.u_atmosphereMieAnisotropy();
    }
    values[185] = frameState.highDynamicRange ? 1.0 : 0.0;
    values[187] = uniformMap.u_minimumBrightness();
    Cartesian2.pack(uniformMap.u_nightFadeDistance(), values, 188);
    Cartesian3.pack(
      colorCorrect ? uniformMap.u_hsbShift() : Cartesian3.ZERO,
      values,
      192,
    );
    if (showUndergroundColor) {
      Color.pack(uniformMap.u_undergroundColor(), values, 196);
      Cartesian4.pack(
        uniformMap.u_undergroundColorAlphaByDistance(),
        values,
        200,
      );
      values[167] = state.eyeHeight;
    }
    if (usesWaterMask) {
      Cartesian4.pack(uniformMap.u_waterMaskTranslationAndScale(), values, 204);
    }
    if (showReflectiveOcean) {
      values[208] = uniformMap.u_zoomedOutOceanSpecularIntensity();
      values[209] = frameState.frameNumber;
    }
    if (highlightFillTile) {
      Color.pack(uniformMap.u_fillHighlightColor(), values, 220);
    }
    if (vectors.hasPolylines) {
      Cartesian2.pack(uniformMap.u_vectorMetersPerUv(), values, 212);
      values[215] = vectorAntialias ? 0.5 : 0.0;
      const viewport = state.viewport;
      values[216] =
        2.0 *
        state.pixelRatio *
        Math.max(
          1.0 / (Math.abs(state.projection[0]) * viewport.width),
          1.0 / (Math.abs(state.projection[5]) * viewport.height),
        );
      values[217] = state.projection[15] === 0.0 ? 1.0 : 0.0;
    }
    values[214] = clippingPolygons?.inverse ? 1.0 : 0.0;
    const defaultGamma =
      frameState.highDynamicRange && !options.applyGamma
        ? state.gamma
        : undefined;
    packImagery(properties, count, values, defaultGamma);

    const entries = [
      { binding: 0, resource: context.allocateUniformBuffer(values) },
    ];
    const entryPoint = command.shaderProgram.fragmentShaderEntryPoint;
    const castsShadow =
      entryPoint === "castShadow" || entryPoint === "castPointShadow";
    const picksVector = entryPoint === "pickDrapedVector";
    if (!castsShadow && !picksVector) {
      const images = uniformMap.u_dayTextures();
      for (let i = 0; i < count; i++) {
        entries.push(
          { binding: 2 * i + 1, resource: images[i].view },
          { binding: 2 * i + 2, resource: images[i].gpuSampler },
        );
      }
      if (usesWaterMask) {
        const binding = 2 * count + 1 + Number(Boolean(enableClippingPlanes));
        const mask = uniformMap.u_waterMask();
        entries.push(
          { binding, resource: mask.view },
          { binding: binding + 1, resource: mask.gpuSampler },
        );
        if (showReflectiveOcean && showOceanWaves) {
          const normalMap = uniformMap.u_oceanNormalMap();
          entries.push(
            { binding: binding + 2, resource: normalMap.view },
            { binding: binding + 3, resource: normalMap.gpuSampler },
          );
        }
      }
      material?.bind(context, entries);
    }
    if (enableClippingPlanes) {
      entries.push({
        binding: 2 * count + 1,
        resource: uniformMap.u_clippingPlanes().view,
      });
    }
    for (const { uniform, binding, pass } of vectors.textures) {
      if (pass === "all" || (pass === "pick" ? picksVector : !castsShadow)) {
        entries.push({ binding, resource: uniformMap[uniform]().view });
      }
    }
    return [context.getBindGroup(pipeline, uniformMap, entries)];
  };
}

function hasWaterMaskMaterial(material) {
  return (
    material !== undefined &&
    (material.type === Material.WaterMaskType ||
      Object.values(material.materials).some(hasWaterMaskMaterial))
  );
}

/**
 * Creates the shader and bind group layout for one globe surface variant.
 * @private
 */
function createGlobeSurfaceShaderProgram(options, globeMaterial) {
  const { frameState, numberOfDayTextures, surfaceTile } = options;
  const encoding = surfaceTile.renderedMesh.encoding;
  const usesWaterMask =
    options.showReflectiveOcean ||
    (options.hasWaterMask && hasWaterMaskMaterial(globeMaterial));
  const vectors = createVectorLayer(
    numberOfDayTextures,
    options,
    usesWaterMask,
  );
  const material = createGlobeMaterial(globeMaterial, vectors.nextBinding);
  const source = createSource(
    encoding,
    numberOfDayTextures,
    options,
    vectors,
    material,
    usesWaterMask,
  );
  return new ShaderProgram({
    context: frameState.context,
    vertexShaderSource: source,
    fragmentShaderSource: source,
    vertexShaderEntryPoint: "vertex",
    fragmentShaderEntryPoint: "fragment",
    pickFragmentEntryPoint: vectors.hasVectors ? "pickDrapedVector" : undefined,
    supportsShadows: true,
    pointShadowCasterSource: `
      @fragment fn castPointShadow(input: SurfaceVertex) -> @location(0) vec4f {
        clipGlobePolygon(input.uv.xy);
        _ = clippingDistance(input.positionEC);
        return encodePointShadow(input.positionEC);
      }`,
    shadowReceiverSource: `
      @fragment fn receiveShadow(input: SurfaceVertex, @builtin(front_facing) facing: bool) -> SurfaceFragment {
        let output = fragmentColorOutput(input, facing);
        let visibility = shadowMultiplier(input.positionEC, normalize(input.normalEC));
        return SurfaceFragment(vec4f(output.color.rgb * visibility, output.color.a), output.depth);
      }`,
    getBindGroups: createBindings(
      encoding,
      numberOfDayTextures,
      options,
      vectors,
      material,
      usesWaterMask,
    ),
  });
}
export default createGlobeSurfaceShaderProgram;
