import {
  Cartesian2,
  Cartesian3,
  Cartesian4,
  Color,
  ComponentDatatype,
  DeveloperError,
  Matrix4,
  dequantizeComponent,
} from "@cesium/core";
import weightedTranslucency from "../Shaders/WebGPU/WeightedTranslucency.js";
import shaderMath from "../Shaders/WebGPU/ShaderMath.js";
import ShaderProgram from "../Renderer/ShaderProgram.js";
import classificationSource from "../Shaders/WebGPU/ClassificationPrimitive.js";
import polylineJoin from "../Shaders/WebGPU/PolylineJoin.js";
import polylineMaterial from "../Shaders/WebGPU/PolylineMaterial.js";
import primitiveSource from "../Shaders/WebGPU/Primitive.js";
import createPrimitiveAppearanceShader from "./PrimitiveAppearanceShader.js";
import DebugAppearance from "./DebugAppearance.js";
import createSurfaceMaterial from "./SurfaceMaterial.js";
import packPolylineMaterial, {
  isPolylineMaterial,
} from "./PolylineMaterial.js";
import SceneMode from "./SceneMode.js";

const uniformFloats = 88;
const instanceFloats = 12;
const colorScratch = new Cartesian4();
const offsetScratch = new Cartesian3();
const modifiedProjectionScratch = new Matrix4();
const rangeScratch = new Cartesian2();
const centerHighScratch = new Cartesian3();
const centerLowScratch = new Cartesian3();
const center3DScratch = new Cartesian3();
const center2DScratch = new Cartesian3();

const debugTypes = {
  float: [1, "vec4f(vec3f(value), 1.0)"],
  vec2: [2, "vec4f(value, 0.0, 1.0)"],
  vec3: [3, "vec4f(value, 1.0)"],
  vec4: [4, "value"],
};

function debugVertexColor(primitive, appearance, attributes) {
  const location = primitive._attributeLocations[appearance.attributeName];
  if (location === undefined) {
    throw new DeveloperError(
      `Debug geometry is missing '${appearance.attributeName}'.`,
    );
  }
  const array = primitive._va[0];
  let attribute;
  for (let i = 0; i < array.numberOfAttributes; i++) {
    const candidate = array.getAttribute(i);
    if (candidate.index === location) {
      attribute = candidate;
      break;
    }
  }
  const [components, expression] = debugTypes[appearance.glslDatatype];
  const { componentDatatype, normalize } = attribute;
  const signed = [
    ComponentDatatype.BYTE,
    ComponentDatatype.SHORT,
    ComponentDatatype.INT,
  ].includes(componentDatatype);
  const scalar =
    componentDatatype === ComponentDatatype.FLOAT || normalize
      ? "f"
      : signed
        ? "i"
        : "u";
  const width =
    components === 3 && ComponentDatatype.getSizeInBytes(componentDatatype) < 4
      ? 4
      : components;
  attributes.push(
    `@location(${location}) debugValue: ${width === 1 ? `${scalar}32` : `vec${width}${scalar}`},`,
  );
  let value =
    width === components ? "input.debugValue" : "input.debugValue.xyz";
  if (scalar !== "f") {
    value = components === 1 ? `f32(${value})` : `vec${components}f(${value})`;
  }
  if (appearance._normalizedVector) {
    value = `(${value} * 0.5 + 0.5)`;
  }
  return expression.replaceAll("value", value);
}

function packDebugInstanceColor(color, attribute, appearance, buffer, offset) {
  const [components] = debugTypes[appearance.glslDatatype];
  const values =
    typeof color === "number"
      ? [color, color, color, 1.0]
      : [
          color.x,
          color.y,
          components >= 3 ? color.z : 0.0,
          components === 4 ? color.w : 1.0,
        ];
  const { normalize, componentDatatype } = attribute;
  const channels = components === 1 ? 3 : components;
  for (let i = 0; i < channels; i++) {
    if (normalize && componentDatatype !== ComponentDatatype.FLOAT) {
      values[i] = dequantizeComponent(values[i], componentDatatype);
    }
    if (appearance._normalizedVector) {
      values[i] = values[i] * 0.5 + 0.5;
    }
  }
  buffer.set(values, offset);
}

function instanceCenter(batchTable, index, highIndex, lowIndex, result) {
  const high = batchTable.getBatchedAttribute(
    index,
    highIndex,
    centerHighScratch,
  );
  const low = batchTable.getBatchedAttribute(index, lowIndex, centerLowScratch);
  return Cartesian3.add(high, low, result);
}

export function inDisplayRange(
  batchTable,
  index,
  rangeIndex,
  bounds,
  frameState,
  state,
) {
  const range = batchTable.getBatchedAttribute(index, rangeIndex, rangeScratch);
  const radius = batchTable.getBatchedAttribute(index, bounds.radius);
  let distanceSquared = state.eyeHeight2D.y;
  if (frameState.mode !== SceneMode.SCENE2D) {
    const center = instanceCenter(
      batchTable,
      index,
      bounds.center3DHigh,
      bounds.center3DLow,
      center3DScratch,
    );
    if (frameState.morphTime !== 1.0) {
      const planar = instanceCenter(
        batchTable,
        index,
        bounds.center2DHigh,
        bounds.center2DLow,
        center2DScratch,
      );
      Cartesian3.fromElements(planar.z, planar.x, planar.y, planar);
      Cartesian3.lerp(planar, center, frameState.morphTime, center);
    }
    distanceSquared = Cartesian3.distanceSquared(
      center,
      frameState.camera.positionWC,
    );
  }
  distanceSquared = Math.max(0.0, distanceSquared - radius * radius);
  return (
    distanceSquared >= range.x * range.x && distanceSquared <= range.y * range.y
  );
}
function createSource(
  primitive,
  material,
  classification,
  polyline,
  stockPolyline,
  appearanceShader,
  debugAppearance,
) {
  const locations = primitive._attributeLocations;
  const singleInstance = primitive._pickIds.length === 1;
  const attributes = [];
  const useRTC = primitive.rtcCenter !== undefined;
  if (useRTC) {
    attributes.push(`@location(${locations.position}) position: vec3f,`);
  }
  for (const name of [
    "position3DHigh",
    "position3DLow",
    "position2DHigh",
    "position2DLow",
  ]) {
    const location = locations[name];
    if (location !== undefined) {
      attributes.push(`@location(${location}) ${name}: vec3f,`);
    }
  }
  if (!singleInstance && locations.batchId !== undefined) {
    attributes.push(`@location(${locations.batchId}) batchId: f32,`);
  }
  const applyOffset = locations.applyOffset;
  if (applyOffset !== undefined) {
    attributes.push(`@location(${applyOffset}) applyOffset: u32,`);
  }
  const useTextureCoordinates =
    classification === undefined &&
    (polyline || material !== undefined || appearanceShader !== undefined);
  let textureCoordinate = "vec2f(0.0)";
  if (useTextureCoordinates && locations.st !== undefined) {
    attributes.push(`@location(${locations.st}) st: vec2f,`);
    textureCoordinate = "input.st";
  } else if (
    useTextureCoordinates &&
    locations.compressedAttributes !== undefined
  ) {
    const location = locations.compressedAttributes;
    const array = primitive._va[0];
    let components;
    for (let index = 0; index < array.numberOfAttributes; index++) {
      const attribute = array.getAttribute(index);
      if (attribute.index === location) {
        components = attribute.componentsPerAttribute;
        break;
      }
    }
    const type = components === 1 ? "f32" : `vec${components}f`;
    attributes.push(`@location(${location}) compressed: ${type},`);
    const packed = components === 1 ? "input.compressed" : "input.compressed.x";
    textureCoordinate = `unpackUV(${packed})`;
  }
  let extrusion = "vec3f(0.0)";
  if (classification?.extruded) {
    if (locations.extrudeDirection !== undefined) {
      attributes.push(
        `@location(${locations.extrudeDirection}) extrudeDirection: vec3f,`,
      );
      extrusion = "input.extrudeDirection";
    } else {
      attributes.push(
        `@location(${locations.compressedAttributes}) compressedDirection: vec2f,`,
      );
      extrusion = "decodeExtrusion(input.compressedDirection)";
    }
    extrusion +=
      " * min(uniforms.extrusion.x, uniforms.extrusion.y * length(position)) * select(0.0, 1.0, uniforms.scene.x == 1.0)";
  }
  let color = "instance.color * uniforms.materialColor";
  if (debugAppearance !== undefined) {
    color = debugAppearance._perInstanceAttribute
      ? "instance.color"
      : debugVertexColor(primitive, debugAppearance, attributes);
  } else if (locations.color !== undefined) {
    attributes.push(`@location(${locations.color}) color: vec4f,`);
    color += " * input.color";
  }
  const sprites = primitive._pointSize !== undefined;
  let projectPosition = `
    let positionEC = (uniforms.modelViewRelativeToEye * vec4f(extrudedPosition, 1.0)).xyz;
    var clip = uniforms.viewProjection * vec4f(extrudedPosition, 1.0);
    let visible = true;
  `;
  if (polyline) {
    attributes.push(
      `@location(${locations.expandAndWidth}) expandAndWidth: vec2f,`,
    );
    for (const prefix of ["prevPosition", "nextPosition"]) {
      for (const suffix of ["3DHigh", "3DLow", "2DHigh", "2DLow"]) {
        const name = prefix + suffix;
        if (locations[name] !== undefined) {
          attributes.push(`@location(${locations[name]}) ${name}: vec3f,`);
        }
      }
    }
    function eyePosition(name) {
      const world = `relativeToEye(input.${name}3DHigh, input.${name}3DLow)`;
      const planar = `relativeToEye(input.${name}2DHigh.zxy, input.${name}2DLow.zxy)`;
      const position =
        locations[`${name}2DHigh`] === undefined
          ? world
          : `mix(${planar}, ${world}, uniforms.scene.x)`;
      return `(uniforms.modelViewRelativeToEye * vec4f(${position}, 1.0)).xyz`;
    }
    projectPosition = `
      let current = (uniforms.modelViewRelativeToEye * vec4f(extrudedPosition, 1.0)).xyz;
      let width = abs(input.expandAndWidth.y) + 0.5;
      let join = polylineJoin(
        current, ${eyePosition("prevPosition")}, ${eyePosition("nextPosition")},
        input.expandAndWidth.y < 0.0, input.expandAndWidth.x, width,
        uniforms.projection, uniforms.viewport.xyz, uniforms.depth.x,
      );
      let positionEC = join.eye;
      var clip = join.clip;
      let visible = join.visible && width >= 1.0;
      let heading = atan2(join.direction.x, join.direction.y) - 1.570796327;
      let angle = floor(heading / 0.7853981634 + 0.5) * 0.7853981634;
    `;
  }
  if (sprites) {
    const show = appearanceShader?.hasPointVisibility
      ? `pointVisible(PrimitiveVertexInput(position, ${textureCoordinate}, ${color}, instanceIndex))`
      : "true";
    projectPosition = `
      let positionEC = (uniforms.modelViewRelativeToEye * vec4f(extrudedPosition, 1.0)).xyz;
      var clip = uniforms.viewProjection * vec4f(extrudedPosition, 1.0);
      let visible = ${show} && clip.w > 0.0 &&
        all(abs(clip.xy) <= vec2f(clip.w));
      let corner = vec2f(f32(input.corner & 1u), f32(input.corner >> 1u));
      let delta = (2.0 * corner - 1.0) * uniforms.viewport.w / uniforms.viewport.xy;
      clip = vec4f(clip.xy + delta * clip.w, clip.zw);
    `;
    attributes.push("@builtin(vertex_index) corner: u32,");
  }
  const stockColor = `samplePolylineMaterial(
    input.position.xy, vec2f(input.uv.x, input.polyline.z),
    input.polyline.x, input.polyline.y, uniforms.viewport.xyz,
    uniforms.lineOptions.xyz, uniforms.lineColor, uniforms.lineSecondaryColor,
  )`;
  const materialColor =
    material === undefined
      ? "input.color"
      : `${material.functionName}(input.uv${material.lighting ? ", input.positionEC" : ""}) * input.color`;
  const baseColor = stockPolyline
    ? `${stockColor} * input.color`
    : materialColor;
  const shade = appearanceShader?.hasFragment
    ? `fragmentMain(PrimitiveFragmentInput(${baseColor}, input.uv, input.positionEC, input.appearancePosition, input.instanceIndex, ${sprites ? "input.pointCoord" : "vec2f(0.0)"}))`
    : baseColor;
  return `${shaderMath}\n${primitiveSource}`
    .replace("GEOMETRY_ATTRIBUTES", attributes.join("\n  "))
    .replace(
      "WORLD_POSITION",
      useRTC
        ? "input.position"
        : "relativeToEye(input.position3DHigh, input.position3DLow)",
    )
    .replace("TEXTURE_COORDINATE", textureCoordinate)
    .replace("EXTRUSION", extrusion)
    .replace(
      "APPEARANCE_POSITION",
      appearanceShader?.hasVertex
        ? `position = vertexMain(PrimitiveVertexInput(position, ${textureCoordinate}, ${color}, instanceIndex));`
        : "",
    )
    .replace("PROJECT_POSITION", projectPosition)
    .replace(
      "APPEARANCE_VARYING",
      appearanceShader?.hasFragment
        ? `@location(8) appearancePosition: vec3f,${sprites ? " @location(9) pointCoord: vec2f," : ""}`
        : "",
    )
    .replace(
      "APPEARANCE_VALUE",
      appearanceShader?.hasFragment
        ? sprites ? ", position, vec2f(corner.x, 1.0 - corner.y)" : ", position"
        : "",
    )
    .replace("INSTANCE_COLOR", color)
    .replace(
      "POLYLINE_VARYING",
      polyline ? "@location(7) polyline: vec3f," : "",
    )
    .replace(
      "POLYLINE_VALUE",
      polyline
        ? ", vec3f(angle, width, clamp(input.expandAndWidth.x, 0.0, 1.0))"
        : "",
    )
    .replace("MATERIAL_COLOR", `return ${shade};`)
    .replace("INSTANCE_UNIFORM", singleInstance ? "instance: Instance," : "")
    .replace(
      "INSTANCE_STORAGE",
      singleInstance
        ? ""
        : "@group(0) @binding(1) var<storage, read> instances: array<Instance>;",
    )
    .replace(
      "INSTANCE_VALUE",
      singleInstance ? "uniforms.instance" : "instances[instanceIndex]",
    )
    .replace(
      "INSTANCE_INDEX",
      singleInstance || locations.batchId === undefined
        ? "0u"
        : "u32(input.batchId)",
    )
    .replace(
      "OFFSET_MASK",
      applyOffset === undefined ? "0.0" : "f32(input.applyOffset)",
    )
    .replace(
      "PLANAR_POSITION",
      locations.position2DHigh === undefined
        ? "position3D"
        : "relativeToEye(input.position2DHigh.zxy, input.position2DLow.zxy)",
    );
}

function createBindings(
  primitive,
  frameState,
  appearance,
  depthFail,
  surfaceMaterial,
  classification,
  polyline,
  stockPolyline,
  appearanceShader,
) {
  // A single 48-byte instance fits in the same aligned upload as the
  // uniforms. Keep a separate storage array only for indexed batches.
  const pickIds = primitive._pickIds;
  const singleInstance = pickIds.length === 1;
  const values = new Float32Array(
    uniformFloats + (singleInstance ? instanceFloats : 0),
  );
  const instances = singleInstance
    ? values.subarray(uniformFloats)
    : new Float32Array(pickIds.length * instanceFloats);
  const batchTable = primitive._batchTable;
  const attributeIndices = primitive._batchTableAttributeIndices;
  const colorIndex = depthFail
    ? (attributeIndices.depthFailColor ?? attributeIndices.color)
    : attributeIndices.color;
  const rangeIndex = attributeIndices.distanceDisplayCondition;
  const bounds = primitive._batchTableBoundingSphereAttributeIndices;
  const debugAttribute =
    appearance instanceof DebugAppearance && appearance._perInstanceAttribute
      ? attributeIndices[appearance.attributeName]
      : undefined;
  if (
    appearance instanceof DebugAppearance &&
    appearance._perInstanceAttribute &&
    debugAttribute === undefined
  ) {
    throw new DeveloperError(
      `Debug geometry instances are missing '${appearance.attributeName}'.`,
    );
  }

  let packedRevision = -1;
  let packedOffsetIndex;
  function bindPrimitive(pipeline, command, context) {
    const state = context.uniformState;
    const rtcModelView = command.uniformMap.u_modifiedModelView?.();
    const modelViewProjection =
      rtcModelView === undefined
        ? state.modelViewProjectionRelativeToEye
        : Matrix4.multiply(
            state.projection,
            rtcModelView,
            modifiedProjectionScratch,
          );
    Matrix4.pack(modelViewProjection, values, 0);
    Cartesian3.pack(state.encodedCameraPositionMCHigh, values, 16);
    Cartesian3.pack(state.encodedCameraPositionMCLow, values, 20);
    Color.pack(
      surfaceMaterial === undefined && !stockPolyline
        ? (appearance.material?.uniforms.color ?? Color.WHITE)
        : Color.WHITE,
      values,
      24,
    );
    values[28] = state.currentFrustum.x;
    values[29] = state.farDepthFromNearPlusOne;
    values[30] = state.oneOverLog2FarDepthFromNearPlusOne;
    values[31] = frameState.useLogDepth ? 1 : 0;
    values[32] = frameState.morphTime;
    values[34] = frameState.highDynamicRange ? 1.0 : 0.0;
    values[35] = state.gamma;

    Matrix4.pack(rtcModelView ?? state.modelViewRelativeToEye, values, 36);
    if (classification !== undefined) {
      values[33] = Number(!command.renderState.stencilTest.enabled);
      values[52] = command.uniformMap.u_globeMinimumAltitude?.() ?? 0.0;
      values[53] = state.geometricToleranceOverMeter;
      values[54] = 1.0;
      values[55] = classification.ignoreShow ? 1.0 : 0.0;
    }

    if (primitive._pointSize !== undefined) {
      values[72] = state.viewport.width;
      values[73] = state.viewport.height;
      values[75] = primitive._pointSize * state.pixelRatio;
    }
    if (polyline) {
      Matrix4.pack(state.projection, values, 56);
      values[72] = state.viewport.width;
      values[73] = state.viewport.height;
      values[74] = state.pixelRatio;
      if (stockPolyline) {
        packPolylineMaterial(appearance.material, values, 76, 80);
      }
    }

    updateInstances(state);
    const buffer = context.allocateUniformBuffer(values);
    const entries = [{ binding: 0, resource: buffer }];
    if (!singleInstance) {
      entries.push({
        binding: 1,
        resource: context.allocateStorageBuffer(instances),
      });
    }
    surfaceMaterial?.bind(
      context,
      appearance.material,
      entries,
      classification !== undefined || appearance.flat,
    );
    appearanceShader?.bind(context, entries);
    return [context.getBindGroup(pipeline, command, entries)];
  }

  function updateInstances(state) {
    const offsetIndex =
      frameState.morphTime === 1
        ? attributeIndices.offset
        : primitive._batchTableOffsetAttribute2DIndex;
    // Distance visibility depends on the camera. Other records are stable
    // until an attribute changes or morphing selects a different offset.
    if (
      rangeIndex === undefined &&
      packedRevision === batchTable._revision &&
      packedOffsetIndex === offsetIndex
    ) {
      return;
    }
    for (let index = 0; index < pickIds.length; ++index) {
      const offset = index * instanceFloats;
      if (debugAttribute !== undefined) {
        const attribute = batchTable.attributes[debugAttribute];
        const value = batchTable.getBatchedAttribute(index, debugAttribute);
        packDebugInstanceColor(value, attribute, appearance, instances, offset);
      } else if (colorIndex === undefined) {
        Color.pack(Color.WHITE, instances, offset);
      } else {
        const color = batchTable.getBatchedAttribute(
          index,
          colorIndex,
          colorScratch,
        );
        instances[offset] = color.x / 255;
        instances[offset + 1] = color.y / 255;
        instances[offset + 2] = color.z / 255;
        instances[offset + 3] = color.w / 255;
      }
      Color.pack(pickIds[index].color, instances, offset + 4);
      const translation =
        offsetIndex === undefined
          ? Cartesian3.ZERO
          : batchTable.getBatchedAttribute(index, offsetIndex, offsetScratch);
      Cartesian3.pack(translation, instances, offset + 8);
      const show =
        attributeIndices.show === undefined
          ? 1
          : batchTable.getBatchedAttribute(index, attributeIndices.show);
      instances[offset + 11] =
        show &&
        (rangeIndex === undefined ||
          inDisplayRange(
            batchTable,
            index,
            rangeIndex,
            bounds,
            frameState,
            state,
          ));
    }

    packedRevision = batchTable._revision;
    packedOffsetIndex = offsetIndex;
  }

  return bindPrimitive;
}

/** @private */
function createPrimitiveShaderProgram(
  primitive,
  frameState,
  appearance,
  depthFail = false,
  classification,
) {
  //>>includeStart('debug', pragmas.debug);
  if (classification === undefined && !primitive.compressVertices) {
    const format = appearance.vertexFormat;
    const locations = primitive._attributeLocations;
    for (const name of ["normal", "st", "tangent", "bitangent"]) {
      if (format?.[name] && locations[name] === undefined) {
        throw new DeveloperError(
          `Appearance/Geometry mismatch. The geometry is missing the '${name}' attribute. Use the appearance's vertexFormat when constructing the geometry.`,
        );
      }
    }
  }
  //>>includeEnd('debug');
  const polyline =
    classification === undefined &&
    primitive._attributeLocations.expandAndWidth !== undefined;
  const stockPolyline = polyline && isPolylineMaterial(appearance.material);
  const material =
    classification?.surfaceMaterial ??
    (classification === undefined && !stockPolyline
      ? createSurfaceMaterial(appearance.material, 2)
      : undefined);
  const appearanceShader =
    classification === undefined
      ? createPrimitiveAppearanceShader(appearance, material?.nextBinding ?? 2)
      : undefined;
  const base = createSource(
    primitive,
    material,
    classification,
    polyline,
    stockPolyline,
    appearanceShader,
    appearance instanceof DebugAppearance ? appearance : undefined,
  );
  const source = `${material?.shader ?? ""}\n${base}\n${weightedTranslucency}
    ${polyline ? polylineJoin : ""}
    ${stockPolyline ? polylineMaterial : ""}
    ${appearanceShader?.source ?? ""}
    ${classification === undefined ? "" : classificationSource}
    ${classification?.coverageSource ?? ""}
  `;
  const bind = createBindings(
    primitive,
    frameState,
    appearance,
    depthFail,
    material,
    classification,
    polyline,
    stockPolyline,
    appearanceShader,
  );
  const bindCoverage = classification?.bindCoverage;
  return new ShaderProgram({
    context: frameState.context,
    // Geometry pages keep separate binding callbacks but can reuse compiled
    // stages and pipelines when their WGSL and render state match.
    shareModules: true,
    vertexShaderSource: source,
    fragmentShaderSource: source,
    vertexShaderEntryPoint: "vertex",
    fragmentShaderEntryPoint: classification?.entryPoint ?? "fragment",
    supportsShadows: true,
    pointShadowCasterSource: `
      @fragment fn castPointShadow(input: VertexOutput) -> @location(0) vec4f {
        if (sampleMaterial(input).a <= 0.0) { discard; }
        return encodePointShadow(input.positionEC);
      }`,
    shadowReceiverSource: `
      fn shadowColorOutput(input: VertexOutput) -> FragmentOutput {
        let output = fragmentColorOutput(input);
        let visibility = shadowMultiplier(input.positionEC, vec3f(0.0));
        return FragmentOutput(vec4f(output.color.rgb * visibility, output.color.a), output.depth);
      }
      @fragment fn receiveShadow(input: VertexOutput) -> FragmentOutput {
        return shadowColorOutput(input);
      }
      @fragment fn receiveShadowOit(input: VertexOutput) -> TranslucencyOutput {
        let output = shadowColorOutput(input);
        return encodeTranslucency(output.color, output.depth, input.position.z);
      }`,
    pickFragmentEntryPoint: "pick",
    oitFragmentEntryPoint: "oit",
    getBindGroups:
      bindCoverage === undefined
        ? bind
        : (pipeline, command, context) => [
            ...bind(pipeline, command, context),
            bindCoverage(pipeline, context),
          ],
  });
}

export default createPrimitiveShaderProgram;
