import { Cartesian3, Cartesian4, Color, Matrix4 } from "@cesium/core";
import ApproximateTerrainHeights from "../Core/ApproximateTerrainHeights.js";
import Buffer from "../Renderer/Buffer.js";
import ShaderProgram from "../Renderer/ShaderProgram.js";
import shaderMath from "../Shaders/WebGPU/ShaderMath.js";
import groundPolyline from "../Shaders/WebGPU/GroundPolyline.js";
import windowToEye from "../Shaders/WebGPU/WindowToEye.js";
import { inDisplayRange } from "./PrimitiveShaderProgram.js";

const attributes3D = {
  position3DHigh: "vec3f",
  position3DLow: "vec3f",
  startHiAndForwardOffsetX: "vec4f",
  startLoAndForwardOffsetY: "vec4f",
  startNormalAndForwardOffsetZ: "vec4f",
  endNormalAndTextureCoordinateNormalizationX: "vec4f",
  rightNormalAndTextureCoordinateNormalizationY: "vec4f",
  batchId: "f32",
};
const attributes2D = {
  position2DHigh: "vec3f",
  position2DLow: "vec3f",
  startHiLo2D: "vec4f",
  offsetAndRight2D: "vec4f",
  startEndNormals2D: "vec4f",
  texcoordNormalization2D: "vec2f",
};

const projectedPolyline = `
  if ground.scene.x != 3.0 {
    let start2D = transformPosition(relativeToEye(vec3f(0.0, input.startHiLo2D.xy), vec3f(0.0, input.startHiLo2D.zw)));
    let segment2D = Segment(
      start2D,
      start2D + transformNormal(vec3f(0.0, input.offsetAndRight2D.xy)),
      transformNormal(vec3f(0.0, input.startEndNormals2D.xy)),
      transformNormal(vec3f(0.0, input.startEndNormals2D.zw)),
      transformNormal(vec3f(0.0, input.offsetAndRight2D.zw)),
      input.texcoordNormalization2D,
    );
    let position2D = transformPosition(relativeToEye(input.position2DHigh.zxy, input.position2DLow.zxy));
    let projected = offsetVolume(position2D, segment2D, width, false, morphing);
    transverse = clamp(sign(segment2D.textureRange.x), 0.0, 1.0);
    let range2D = normalizedRange(segment2D.textureRange);

    if morphing {
      let t = ground.scene.w;
      segment.start = mix(segment2D.start, segment3D.start, t);
      segment.end = mix(segment2D.end, segment3D.end, t);
      let forward = normalize(segment.end - segment.start);
      segment.startNormal = forward;
      segment.endNormal = -forward;
      segment.right = normalize(mix(segment2D.right, segment3D.right, t));
      position = mix(projected, position, t);
      range = mix(range2D, range, t);
    } else {
      position = projected;
      segment = segment2D;
      range = range2D;
    }
  }
`;

const scratchColor = new Cartesian4();
const scratchInverseProjection = new Matrix4();
const materialMappings = {
  PolylineDash: 1,
  PolylineOutline: 2,
  PolylineGlow: 3,
  PolylineArrow: 4,
};

function createBindings(groundPrimitive, primitive) {
  const batch = primitive._batchTable;
  const indices = primitive._batchTableAttributeIndices;
  const range = indices.distanceDisplayCondition;
  const bounds = primitive._batchTableBoundingSphereAttributeIndices;
  const instanceData = new Float32Array(12 * primitive._pickIds.length);

  return (pipeline, command, context) => {
    const state = context.uniformState;
    const frame = state.frameState;
    const values = new Float32Array(84);
    const material = groundPrimitive.appearance.material;
    const uniforms = material?.uniforms;
    const viewport = state.viewportCartesian4;
    const projection = state.projection;
    Matrix4.pack(state.modelViewRelativeToEye, values, 0);
    Matrix4.pack(projection, values, 16);
    Matrix4.pack(
      Matrix4.inverse(projection, scratchInverseProjection),
      values,
      32,
    );
    Cartesian3.pack(state.encodedCameraPositionMCHigh, values, 48);
    Cartesian3.pack(state.encodedCameraPositionMCLow, values, 52);
    values[56] = viewport.x;
    values[57] = context.framebufferHeight - viewport.y - viewport.w;
    values[58] = viewport.z;
    values[59] = viewport.w;
    values[60] = state.currentFrustum.x;
    values[61] = state.currentFrustum.y;
    values[62] = state.log2FarDepthFromNearPlusOne;
    values[63] = frame.useLogDepth ? 1.0 : 0.0;
    values[64] =
      (2.0 * state.pixelRatio) / (Math.abs(projection[0]) * viewport.z);
    values[65] =
      (2.0 * state.pixelRatio) / (Math.abs(projection[5]) * viewport.w);
    values[66] = state.geometricToleranceOverMeter;
    values[67] = frame.mapProjection.ellipsoid.minimumRadius;
    values[68] = frame.mode;
    values[69] = groundPrimitive.debugShowShadowVolume ? 1.0 : 0.0;
    values[70] = frame.highDynamicRange ? state.gamma : 0.0;
    values[71] = frame.morphTime;
    values[72] = materialMappings[material?.type] ?? 0;
    values[73] =
      uniforms?.dashLength ??
      uniforms?.outlineWidth ??
      uniforms?.glowPower ??
      0;
    values[74] = uniforms?.dashPattern ?? uniforms?.taperPower ?? 0;
    values[75] = state.pixelRatio;
    Color.pack(uniforms?.color ?? Color.WHITE, values, 76);
    Color.pack(
      uniforms?.gapColor ?? uniforms?.outlineColor ?? Color.TRANSPARENT,
      values,
      80,
    );

    for (const [index, pickId] of primitive._pickIds.entries()) {
      const offset = index * 12;
      if (indices.color === undefined) {
        Color.pack(Color.WHITE, instanceData, offset);
      } else {
        const color = batch.getBatchedAttribute(
          index,
          indices.color,
          scratchColor,
        );
        instanceData.set(
          [color.x / 255.0, color.y / 255.0, color.z / 255.0, color.w / 255.0],
          offset,
        );
      }
      Color.pack(pickId.color, instanceData, offset + 4);
      instanceData[offset + 8] = batch.getBatchedAttribute(
        index,
        indices.width,
      );
      const show =
        indices.show === undefined ||
        batch.getBatchedAttribute(index, indices.show);
      instanceData[offset + 9] =
        show &&
        (range === undefined ||
          inDisplayRange(batch, index, range, bounds, frame, state));
    }

    const buffer = context.allocateUniformBuffer(values);
    const instances = Buffer.createStorageBuffer({
      context,
      typedArray: instanceData,
    });
    context.destroyAfterFrame(instances);

    return [
      context.device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: buffer },
          { binding: 1, resource: { buffer: instances._getBuffer() } },
          {
            binding: 2,
            resource: (state.globeDepthTexture ?? context.defaultTexture).view,
          },
        ],
      }),
    ];
  };
}

/** @private */
function createGroundPolylineShaderProgram(groundPrimitive, frameState) {
  const primitive = groundPrimitive._primitive;
  const locations = primitive._attributeLocations;
  const projected = locations.position2DHigh !== undefined;
  const attributes = projected
    ? { ...attributes3D, ...attributes2D }
    : attributes3D;
  const definitions = Object.entries(attributes).map(
    ([name, type]) => `@location(${locations[name]}) ${name}: ${type},`,
  );
  const code = groundPolyline
    .replace("GROUND_POLYLINE_ATTRIBUTES", definitions.join("\n  "))
    .replace("PROJECTED_POLYLINE", projected ? projectedPolyline : "")
    .replace(
      "MAX_TERRAIN_HEIGHT",
      ApproximateTerrainHeights._defaultMaxTerrainHeight.toFixed(1),
    );
  const source = `${shaderMath}\n${windowToEye}\n${code}`;
  return new ShaderProgram({
    context: frameState.context,
    vertexShaderSource: source,
    fragmentShaderSource: source,
    vertexShaderEntryPoint: "vertex",
    fragmentShaderEntryPoint: "fragment",
    pickFragmentEntryPoint: "pick",
    getBindGroups: createBindings(groundPrimitive, primitive),
  });
}

export default createGroundPolylineShaderProgram;
