import {
  Cartesian2,
  Cartesian3,
  Cartesian4,
  Color,
  Matrix3,
  Matrix4,
} from "@cesium/core";
import BindGroupCache from "../Renderer/BindGroupCache.js";
import ShaderProgram from "../Renderer/ShaderProgram.js";
import postProcessDepth from "../Shaders/WebGPU/PostProcessDepth.js";
import intersectBox from "../Shaders/WebGPU/Voxels/IntersectBox.js";
import intersectClippingPlanes from "../Shaders/WebGPU/Voxels/IntersectClippingPlanes.js";
import intersectCylinder from "../Shaders/WebGPU/Voxels/IntersectCylinder.js";
import intersectEllipsoid from "../Shaders/WebGPU/Voxels/IntersectEllipsoid.js";
import intersectLongitude from "../Shaders/WebGPU/Voxels/IntersectLongitude.js";
import intersectPlane from "../Shaders/WebGPU/Voxels/IntersectPlane.js";
import intersectionUtils from "../Shaders/WebGPU/Voxels/IntersectionUtils.js";
import megatexture from "../Shaders/WebGPU/Voxels/Megatexture.js";
import octree from "../Shaders/WebGPU/Voxels/Octree.js";
import voxelSource from "../Shaders/WebGPU/Voxels/Voxel.js";
import createCustomShaderUniforms, {
  getUniformLayout,
  packUniformValue,
} from "./Model/CustomShaderUniforms.js";
import VoxelMetadataOrder from "./VoxelMetadataOrder.js";
import processVoxelProperties from "./processVoxelProperties.js";
import VoxelRenderResources from "./VoxelRenderResources.js";

const matrixScratch = new Matrix4();

const unpackLeafSamples = /* wgsl */ `
  let nodesPerRow = uniforms.octree.y;
  let height = i32(textureDimensions(octreeLeafNodes).y);
  let pixel = vec2i((node.index % nodesPerRow) * 2, height - 1 - node.index / nodesPerRow);
  let weights = textureLoad(octreeLeafNodes, pixel, 0);
  let indices = textureLoad(octreeLeafNodes, pixel + vec2i(1, 0), 0);
  let weight = f32(unpackOctreeIndex(weights.xy)) / 65535.0;
  let firstTile = select(coordinates, parentCoordinates(coordinates), weights.z > 0.0);
  let nextTile = select(coordinates, parentCoordinates(coordinates), weights.w > 0.0);
  samples[0] = SampleData(unpackOctreeIndex(indices.xy), firstTile, vec3f(0.0), vec3f(0.0), 1.0 - weight);
  samples[1] = SampleData(unpackOctreeIndex(indices.zw), nextTile, vec3f(0.0), vec3f(0.0), weight);
`;

const unpackLeaf = /* wgsl */ `
  let tile = select(coordinates, parentCoordinates(coordinates), node.flag == OCTREE_LEAF_FROM_PARENT && !ROOT_TILE_ONLY);
  samples[0] = SampleData(node.index, tile, vec3f(0.0), vec3f(0.0), 1.0);
`;

function createShapeUniforms(shape) {
  const declarations = [];
  const fields = [];
  let size = 0;
  for (const [name, value] of Object.entries(shape.shaderUniforms)) {
    const type =
      typeof value === "number"
        ? "float"
        : value instanceof Matrix3
          ? "mat3"
          : value instanceof Cartesian2
            ? "vec2"
            : "vec3";
    const layout = getUniformLayout(type);
    const { columns, rows } = layout;
    const columnStride = rows < 3 ? rows : 4;
    fields.push({ name, type, offset: size, columns, rows, columnStride });
    declarations.push(`@align(16) ${name}: ${layout.type},`);
    size += Math.ceil((columns * columnStride) / 4) * 4;
  }
  const values = new Float32Array(size);
  return {
    source: `struct ShapeUniforms { ${declarations.join("\n")} }
      @group(0) @binding(6) var<uniform> shape: ShapeUniforms;`,
    bind(context, entries) {
      for (const field of fields) {
        packUniformValue(shape.shaderUniforms[field.name], field, values);
      }
      bindUniformBuffer(context, entries, 6, values);
    },
  };
}

function bindUniformBuffer(context, entries, binding, typedArray) {
  const buffer = context.allocateUniformBuffer(typedArray);
  entries.push({ binding, resource: buffer });
}

function metadataOrder(primitive) {
  if (primitive.provider.metadataOrder !== VoxelMetadataOrder.Y_UP) {
    return "";
  }
  if (primitive.provider.shape === "BOX") {
    return "inputCoordinate = vec3f(inputCoordinate.xz, f32(uniforms.inputDimensions.z) - inputCoordinate.y);";
  }
  if (primitive.provider.shape === "CYLINDER") {
    const offset = primitive._shape.shaderDefines
      .CYLINDER_HAS_SHAPE_BOUNDS_ANGLE
      ? ""
      : `if (sample.tileCoordinates.w == 0) {
           let count = f32(uniforms.inputDimensions.z);
           angle = fract((angle + 0.5 * count) / count) * count;
         }`;
    return `var angle = inputCoordinate.y; ${offset}
      inputCoordinate = vec3f(inputCoordinate.xz, angle);`;
  }
  return "";
}

function angularBoundsKind(defines, name) {
  if (defines[`${name}_RANGE_EQUAL_ZERO`]) {
    return 3;
  }
  if (defines[`${name}_RANGE_OVER_HALF`]) {
    return 2;
  }
  return Number(Boolean(defines[`${name}_RANGE_UNDER_HALF`]));
}

function latitudeBoundsKind(defines, name, regular, flipped) {
  if (defines[`${name}_${flipped}_HALF`]) {
    return 3;
  }
  if (defines[`${name}_EQUAL_HALF`]) {
    return 2;
  }
  return Number(Boolean(defines[`${name}_${regular}_HALF`]));
}

function shapeShader(primitive) {
  const defines = primitive._shape.shaderDefines;
  if (primitive.provider.shape === "BOX") {
    return `const WRAP_AXIS: i32 = -1;
${intersectBox}`;
  }
  if (primitive.provider.shape === "CYLINDER") {
    const angleKind = angularBoundsKind(
      defines,
      "CYLINDER_HAS_RENDER_BOUNDS_ANGLE",
    );
    const shapeBounds = Boolean(defines.CYLINDER_HAS_SHAPE_BOUNDS_ANGLE);
    return `
      const WRAP_AXIS: i32 = ${shapeBounds ? -1 : 1};
      const CYLINDER_RADIUS_FLAT = ${Boolean(defines.CYLINDER_HAS_RENDER_BOUNDS_RADIUS_FLAT)};
      const CYLINDER_RADIUS_MIN: i32 = ${defines.CYLINDER_INTERSECTION_INDEX_RADIUS_MIN ?? -1};
      const CYLINDER_ANGLE_INDEX: i32 = ${defines.CYLINDER_INTERSECTION_INDEX_ANGLE ?? -1};
      const CYLINDER_ANGLE_KIND: i32 = ${angleKind};
      const CYLINDER_SHAPE_BOUNDS = ${shapeBounds};
      ${intersectLongitude}
      ${intersectCylinder}
    `;
  }

  const longitudeKind = angularBoundsKind(
    defines,
    "ELLIPSOID_HAS_RENDER_BOUNDS_LONGITUDE",
  );
  const minLatitudeKind = latitudeBoundsKind(
    defines,
    "ELLIPSOID_HAS_RENDER_BOUNDS_LATITUDE_MIN",
    "UNDER",
    "OVER",
  );
  const maxLatitudeKind = latitudeBoundsKind(
    defines,
    "ELLIPSOID_HAS_RENDER_BOUNDS_LATITUDE_MAX",
    "OVER",
    "UNDER",
  );
  const shapeLongitude = Boolean(defines.ELLIPSOID_HAS_SHAPE_BOUNDS_LONGITUDE);
  const shapeLatitude = Boolean(defines.ELLIPSOID_HAS_SHAPE_BOUNDS_LATITUDE);
  return `
    const WRAP_AXIS: i32 = ${shapeLongitude ? -1 : 0};
    const ELLIPSOID_LONGITUDE_KIND: i32 = ${longitudeKind};
    const ELLIPSOID_LONGITUDE_INDEX: i32 = ${defines.ELLIPSOID_INTERSECTION_INDEX_LONGITUDE ?? -1};
    const ELLIPSOID_MIN_LATITUDE_KIND: i32 = ${minLatitudeKind};
    const ELLIPSOID_MIN_LATITUDE_INDEX: i32 = ${defines.ELLIPSOID_INTERSECTION_INDEX_LATITUDE_MIN ?? -1};
    const ELLIPSOID_MAX_LATITUDE_KIND: i32 = ${maxLatitudeKind};
    const ELLIPSOID_MAX_LATITUDE_INDEX: i32 = ${defines.ELLIPSOID_INTERSECTION_INDEX_LATITUDE_MAX ?? -1};
    const ELLIPSOID_SHAPE_LONGITUDE = ${shapeLongitude};
    const ELLIPSOID_SHAPE_LATITUDE = ${shapeLatitude};
    ${intersectLongitude}
    ${intersectEllipsoid}
  `;
}

/** @private */
function createVoxelShaderProgram(primitive, context) {
  const shape = primitive._shape;
  const shapeUniforms = createShapeUniforms(shape);
  const custom = primitive._customShader;
  const fragment = custom.fragmentShaderText;
  // Both fields depend on the computed step. Search the whole shader source,
  // since users can pass the fragment input to another function.
  const materialUsesStep = /\b(?:normalEC|travelDistance)\b/.test(fragment);
  const {
    sampleCount,
    clippingCount,
    clipsUnion,
    clippingIndex,
    depthIndex,
    intersectionCount,
  } = new VoxelRenderResources(primitive);
  const metadata = processVoxelProperties(primitive, context, 7);
  const customUniforms = createCustomShaderUniforms(
    custom,
    fragment,
    metadata.nextBinding,
  );
  const shapeCode = shapeShader(primitive);
  const source = [
    `const ELLIPSOID_SHAPE = ${primitive.provider.shape === "ELLIPSOID"};`,
    `const MATERIAL_USES_STEP = ${materialUsesStep};`,
    `const SAMPLE_COUNT: i32 = ${sampleCount};`,
    `const ROOT_TILE_ONLY = ${primitive._availableLevels === 1 && sampleCount === 1};`,
    `const INTERSECTION_COUNT: i32 = ${intersectionCount};`,
    `const DEPTH_INDEX: i32 = ${depthIndex};`,
    `const DEPTH_TEST = ${primitive._depthTest};`,
    `const CLIP_COUNT: i32 = ${clippingCount};`,
    `const CLIP_INDEX: i32 = ${clippingIndex};`,
    `const CLIP_UNION = ${clipsUnion};`,
    shapeUniforms.source,
    customUniforms.source,
    postProcessDepth,
    intersectionUtils,
    intersectPlane.replace(
      "CLIPPING_PLANES_FUNCTION",
      clippingCount > 0 ? intersectClippingPlanes : "",
    ),
    shapeCode,
    octree
      .replace("METADATA_ORDER", metadataOrder(primitive))
      .replace(
        "LOAD_LEAF_SAMPLES",
        sampleCount === 1 ? unpackLeaf : unpackLeafSamples,
      ),
    megatexture,
    metadata.source,
    fragment,
    voxelSource.replace(
      "CLIP_INTERSECTIONS",
      clippingCount > 0 ? "intersectClippingPlanes(local, intersections);" : "",
    ),
  ].join("\n");
  const values = new Float32Array(128);
  const integers = new Int32Array(values.buffer);
  const bindGroups = new BindGroupCache();
  return new ShaderProgram({
    context,
    vertexShaderSource: source,
    fragmentShaderSource: source,
    vertexShaderEntryPoint: "vertex",
    fragmentShaderEntryPoint: "fragment",
    getBindGroups(pipeline, command, context) {
      const state = context.uniformState;
      const uniforms = primitive._uniforms;
      const orthographic = state.orthographicIn3D;
      // The automatic GLSL uniform uses zero to signal orthographic projection.
      // The WebGPU voxel shader unprojects rays and depth with the matrix itself.
      if (orthographic) {
        const projection = state.projection;
        const x = 1 / projection[0];
        const y = 1 / projection[5];
        const z = 1 / projection[10];
        values.set(
          [
            x,
            0,
            0,
            0,
            0,
            y,
            0,
            0,
            0,
            0,
            z,
            0,
            -projection[12] * x,
            -projection[13] * y,
            -projection[14] * z,
            1,
          ],
          0,
        );
      } else {
        Matrix4.pack(state.inverseProjection, values, 0);
      }
      Matrix4.pack(uniforms.transformPositionViewToLocal, values, 16);
      Matrix4.pack(
        Matrix4.fromRotationTranslation(
          uniforms.transformDirectionViewToLocal,
          Cartesian3.ZERO,
          matrixScratch,
        ),
        values,
        32,
      );
      Matrix4.pack(
        Matrix4.fromRotationTranslation(
          state.normal,
          Cartesian3.ZERO,
          matrixScratch,
        ),
        values,
        48,
      );
      const viewport = state.viewport;
      values.set([viewport.x, viewport.y, viewport.width, viewport.height], 64);
      Cartesian4.pack(uniforms.ndcSpaceAxisAlignedBoundingBox, values, 68);
      Cartesian3.pack(uniforms.cameraPositionLocal, values, 72);
      Cartesian3.pack(uniforms.cameraDirectionLocal, values, 76);
      Cartesian3.pack(uniforms.cameraTileUv, values, 80);
      Cartesian4.pack(uniforms.cameraTileCoordinates, integers, 84);
      Cartesian3.pack(uniforms.dimensions, integers, 88);
      Cartesian3.pack(uniforms.inputDimensions, integers, 92);
      Cartesian3.pack(uniforms.paddingBefore, integers, 96);
      Cartesian3.pack(uniforms.megatextureTileCounts, integers, 100);
      integers[104] = uniforms.octreeInternalNodeTilesPerRow;
      integers[105] = uniforms.octreeLeafNodeTilesPerRow;
      values.set(
        [
          state.currentFrustum.x,
          state.currentFrustum.y,
          state.log2FarDepthFromNearPlusOne,
          Number(primitive._useLogDepth),
        ],
        108,
      );
      Color.pack(uniforms.pickColor, values, 112);
      const depthTexture = state.globeDepthTexture;
      values.set(
        [
          uniforms.stepSize,
          Number(orthographic),
          Number(
            depthTexture !== undefined &&
              depthTexture !== context._emptyGlobeDepthTexture,
          ),
          Number(primitive.nearestSampling),
        ],
        116,
      );
      Cartesian3.pack(state.lightDirectionEC, values, 120);
      const { inputDimensions, megatextureTileCounts } = uniforms;
      values[124] = 1 / (inputDimensions.x * megatextureTileCounts.x);
      values[125] = 1 / (inputDimensions.y * megatextureTileCounts.y);
      values[126] = 1 / (inputDimensions.z * megatextureTileCounts.z);

      const entries = [
        { binding: 1, resource: uniforms.octreeInternalNodeTexture.view },
        { binding: 5, resource: (depthTexture ?? context.defaultTexture).view },
      ];
      if (shape.renderBoundPlanes !== undefined) {
        entries.push({
          binding: 3,
          resource: uniforms.renderBoundPlanesTexture.view,
        });
      }
      if (sampleCount > 1) {
        entries.push({
          binding: 2,
          resource: uniforms.octreeLeafNodeTexture.view,
        });
      }
      if (clippingCount > 0) {
        entries.push({
          binding: 4,
          resource: uniforms.clippingPlanesTexture.view,
        });
      }
      bindUniformBuffer(context, entries, 0, values);
      shapeUniforms.bind(context, entries);
      customUniforms.bind(context, entries);
      for (const { index, binding, sampler } of metadata.bindingEntries) {
        const texture = uniforms.megatextureTextures[index];
        entries.push({
          binding,
          resource: sampler ? texture.gpuSampler : texture.view,
        });
      }
      return [bindGroups.get(context.device, pipeline, command, entries)];
    },
  });
}

export default createVoxelShaderProgram;
