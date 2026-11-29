import {
  Cartesian2,
  Cartesian3,
  Cartesian4,
  Color,
  ComponentDatatype,
  Matrix3,
  Matrix4,
  PrimitiveType,
} from "@cesium/core";
import clippingPlanesShader from "../../Shaders/WebGPU/ClippingPlanes.js";
import atmosphereCommon from "../../Shaders/WebGPU/AtmosphereCommon.js";
import exaggerateModelHeight from "../../Shaders/WebGPU/ExaggerateModelHeight.js";
import eyeToGeodeticDelta from "../../Shaders/WebGPU/EyeToGeodeticDelta.js";
import imageryLayer from "../../Shaders/WebGPU/ImageryLayer.js";
import weightedTranslucency from "../../Shaders/WebGPU/WeightedTranslucency.js";
import BindGroupCache from "../../Renderer/BindGroupCache.js";
import Pass from "../../Renderer/Pass.js";
import ShaderProgram from "../../Renderer/ShaderProgram.js";
import Texture from "../../Renderer/Texture.js";
import modelSource from "../../Shaders/WebGPU/Model.js";
import modelAtmosphere from "../../Shaders/WebGPU/ModelAtmosphere.js";
import imageBasedLightingSource from "../../Shaders/WebGPU/ModelImageBasedLighting.js";
import modelClippingPolygons from "../../Shaders/WebGPU/ModelClippingPolygons.js";
import modelFeatureSource from "../../Shaders/WebGPU/ModelFeature.js";
import modelMicrofacet from "../../Shaders/WebGPU/ModelMicrofacet.js";
import vectorClipping from "../../Shaders/WebGPU/VectorClipping.js";
import vectorGrid from "../../Shaders/WebGPU/VectorGrid.js";
import createDrapedVectorShader from "../DrapedVectorShader.js";
import DynamicAtmosphereLightingType from "../DynamicAtmosphereLightingType.js";
import EdgeDisplayMode from "../EdgeDisplayMode.js";
import SceneMode from "../SceneMode.js";
import LightingModel from "./LightingModel.js";
import createModelCustomShader from "./ModelCustomShader.js";
import createModelMaterialExtensions from "./ModelMaterialExtensions.js";
import ModelComponents from "../ModelComponents.js";
import PointCloudStylingPipelineStage from "./PointCloudStylingPipelineStage.js";
import VertexAttributeSemantic from "../VertexAttributeSemantic.js";

const normalScratch = new Matrix4();
const uvTransformScratch = new Matrix4();
const white = Object.freeze(new Cartesian4(1, 1, 1, 1));
const modelUniformFloats = 128;
const imageryUniformFloats = 28;
const planarFillIdBinding = 41;
const planarFillFeatureBinding = 42;
const firstImageryBinding = 44;

function attributeLayout(resources, name) {
  const location = resources.shaderBuilder.attributeLocations[name];
  const attribute = resources.attributes.find(
    (value) => value.index === location,
  );
  if (attribute?.vertexBuffer === undefined) {
    return undefined;
  }
  const {
    componentDatatype = ComponentDatatype.FLOAT,
    componentsPerAttribute: components,
    normalize,
  } = attribute;
  let scalarType = "f32";
  if (!normalize && componentDatatype !== ComponentDatatype.FLOAT) {
    scalarType =
      componentDatatype === ComponentDatatype.BYTE ||
      componentDatatype === ComponentDatatype.SHORT ||
      componentDatatype === ComponentDatatype.INT
        ? "i32"
        : "u32";
  }
  return {
    components,
    location,
    type: components === 1 ? scalarType : `vec${components}<${scalarType}>`,
  };
}

function getInstanceTransforms(declare, resources) {
  function readTransform(suffix) {
    const rows = [0, 1, 2].map((row) =>
      declare(
        `a_instancingTransform${suffix}Row${row}`,
        `instance${suffix}Row${row}`,
      ),
    );
    if (rows.every((row) => row !== undefined)) {
      return `transpose(mat4x4f(${rows.map((row) => `input.${row.field}`).join(", ")}, vec4f(0.0, 0.0, 0.0, 1.0)))`;
    }

    const translation = declare(
      `a_instanceTranslation${suffix}`,
      `instanceTranslation${suffix}`,
    );
    const scale = declare("a_instanceScale", "instanceScale");
    if (translation === undefined && (suffix === "2D" || scale === undefined)) {
      return undefined;
    }
    const t =
      translation === undefined ? "vec3f(0.0)" : `input.${translation.field}`;
    const v = scale === undefined ? "vec3f(1.0)" : `input.${scale.field}`;
    return `translateAndScale(${t}, ${v})`;
  }

  const primary = readTransform("");
  const projected =
    resources.uniformMap.u_modelView2D === undefined
      ? undefined
      : readTransform("2D");
  if (primary === undefined) {
    const position2D = declare("a_position2D", "position2D");
    const positions =
      position2D === undefined
        ? "var positionEC = (uniforms.modelView * position).xyz; var clip = uniforms.modelViewProjection * position;"
        : `let eye = uniforms.instancedModelView2D * vec4f(input.${position2D.field}, 1.0);
           var positionEC = eye.xyz;
           var clip = uniforms.projection * eye;`;
    return {
      positions,
      normal: "NORMAL",
      usesModelViewProjection: position2D === undefined,
      usesModelView: position2D === undefined,
      usesProjectedMatrix: position2D !== undefined,
    };
  }

  const legacy = resources.uniformMap.u_instance_nodeTransform !== undefined;
  // Apply the instancing transforms directly to vectors. A full matrix
  // product for each vertex repeats work that only its position and normal use.
  const position = legacy
    ? "uniforms.instancedModelView * (instance * (uniforms.instanceNodeTransform * position))"
    : "uniforms.modelView * (instance * position)";
  const positions = [
    `let instance = ${primary};`,
    projected === undefined
      ? `let eye = ${position};`
      : `let eye = uniforms.instancedModelView2D * (${projected} * position);`,
    "var positionEC = eye.xyz;",
    "var clip = uniforms.projection * eye;",
  ];
  const normal = legacy
    ? "(uniforms.instancedModelView * (instance * (uniforms.instanceNodeTransform * vec4f(NORMAL, 0.0)))).xyz"
    : "(uniforms.normal * (instance * vec4f(NORMAL, 0.0))).xyz";
  return {
    positions: positions.join("\n  "),
    normal,
    usesModelView: !legacy && projected === undefined,
    usesLegacyMatrices: legacy,
    usesProjectedMatrix: projected !== undefined,
  };
}

function getVertexDeformation(resources, declare, normal, needsTangent) {
  const { primitive } = resources.runtimePrimitive;
  const code = [
    "var positionMC = input.position;",
    normal === undefined
      ? "var normalMC = vec3f(0.0, 0.0, 1.0);"
      : "var normalMC = input.normal;",
  ];
  const bindings = [];
  const tangent = needsTangent ? declare("a_tangentMC", "tangent") : undefined;
  if (needsTangent) {
    const value =
      tangent === undefined
        ? "vec4f(1.0, 0.0, 0.0, 1.0)"
        : `input.${tangent.field}`;
    code.push(
      `var tangentMC = ${value}.xyz;`,
      `let tangentSignMC = ${value}.w;`,
    );
  }
  let hasMorphs = false;
  for (const [index] of (primitive.morphTargets ?? []).entries()) {
    const position = declare(
      `a_targetPosition_${index}`,
      `targetPosition${index}`,
    );
    const normalDelta =
      normal === undefined
        ? undefined
        : declare(`a_targetNormal_${index}`, `targetNormal${index}`);
    const tangentDelta = needsTangent
      ? declare(`a_targetTangent_${index}`, `targetTangent${index}`)
      : undefined;
    if (position !== undefined) {
      code.push(
        `positionMC += input.${position.field} * morphWeights[${index}];`,
      );
    }
    if (normalDelta !== undefined) {
      code.push(
        `normalMC += input.${normalDelta.field} * morphWeights[${index}];`,
      );
    }
    if (tangentDelta !== undefined) {
      code.push(
        `tangentMC += input.${tangentDelta.field} * morphWeights[${index}];`,
      );
    }
    hasMorphs ||=
      position !== undefined ||
      normalDelta !== undefined ||
      tangentDelta !== undefined;
  }
  if (hasMorphs) {
    bindings.push(
      "@group(0) @binding(16) var<storage, read> morphWeights: array<f32>;",
    );
  }

  const jointSets = [];
  if (resources.uniformMap.u_jointMatrices !== undefined) {
    for (const attribute of primitive.attributes) {
      if (attribute.semantic !== VertexAttributeSemantic.JOINTS) {
        continue;
      }
      const set = attribute.setIndex;
      const joints = declare(`a_joints_${set}`, `joints${set}`);
      const weights = declare(`a_weights_${set}`, `weights${set}`);
      if (joints !== undefined && weights !== undefined) {
        jointSets.push(set);
      }
    }
  }
  const hasSkin = jointSets.length > 0;
  if (hasSkin) {
    bindings.push(
      "@group(0) @binding(17) var<storage, read> jointMatrices: array<mat4x4f>;",
    );
    code.push("var skinMatrix = mat4x4f();");
    for (const set of jointSets) {
      code.push(
        `for (var influence = 0u; influence < 4u; influence++) {
            skinMatrix += jointMatrices[u32(input.joints${set}[influence])] * input.weights${set}[influence];
         }`,
      );
    }
    code.push("positionMC = (skinMatrix * vec4f(positionMC, 1.0)).xyz;");
    if (normal !== undefined) {
      code.push("normalMC = (skinMatrix * vec4f(normalMC, 0.0)).xyz;");
    }
    if (needsTangent) {
      code.push("tangentMC = (skinMatrix * vec4f(tangentMC, 0.0)).xyz;");
    }
  }
  if (needsTangent) {
    code.push("let bitangentMC = cross(normalMC, tangentMC) * tangentSignMC;");
  }
  return { code: code.join("\n  "), bindings, hasMorphs, hasSkin };
}

const materialTextures = [
  {
    name: "baseColor",
    uniform: "u_baseColorTexture",
    source: (sample) =>
      `let texel = ${sample}; color *= vec4f(srgbToLinear(texel.rgb), texel.a);`,
  },
  {
    name: "metallicRoughness",
    uniform: "u_metallicRoughnessTexture",
    source: (sample) =>
      `let mr = ${sample}; metallic *= mr.b; roughness *= mr.g;`,
  },
  {
    name: "normal",
    uniform: "u_normalTexture",
    source: (sample, uv) =>
      `normal = normalFromMap(input, normal, ${uv}, ${sample}.rgb * 2.0 - 1.0);`,
  },
  {
    name: "occlusion",
    uniform: "u_occlusionTexture",
    source: (sample) =>
      `occlusion = mix(1.0, ${sample}.r, uniforms.colorOptions.z);`,
  },
  {
    name: "emissive",
    uniform: "u_emissiveTexture",
    source: (sample) => `emissive *= srgbToLinear(${sample}.rgb);`,
  },
];

function addModelFeature(
  resources,
  declare,
  textureCoordinate,
  bindings,
  coordinates,
  values,
) {
  const feature = resources.selectedFeatureIds;
  if (
    feature === undefined ||
    resources.uniformMap.model_batchTexture === undefined
  ) {
    return undefined;
  }
  bindings.push(
    "@group(0) @binding(26) var featureStyles: texture_2d<f32>;",
    "@group(0) @binding(27) var featurePickColors: texture_2d<f32>;",
  );
  if (feature instanceof ModelComponents.FeatureIdTexture) {
    const reader = feature.textureReader;
    const coordinate = textureCoordinate(reader.texCoord ?? 0);
    if (coordinate === undefined) {
      return undefined;
    }
    const featureIndex =
      resources.runtimePrimitive.primitive.featureIds.indexOf(feature);
    const uniform = `u_featureIdTexture_${featureIndex}`;
    const channels = Array.from(reader.channels, (channel, index) =>
      index === 0 ? `bytes.${channel}` : `(bytes.${channel} << ${index * 8}u)`,
    );
    bindings.push(
      "@group(0) @binding(28) var featureIds: texture_2d<f32>;",
      "@group(0) @binding(29) var featureIdSampler: sampler;",
    );
    return {
      uniform,
      source: modelFeatureSource.replace(
        "MODEL_FEATURE_ID",
        `let transformed = (uniforms.featureTransform * vec4f(input.${coordinate}, 1.0, 0.0)).xy;
         let uv = vec2f(transformed.x, 1.0 - transformed.y);
         let bytes = vec4u(round(textureSampleLevel(featureIds, featureIdSampler, uv, 0.0) * 255.0));
         return ${channels.join(" | ")};`,
      ),
    };
  }

  const prefix = resources.selectedFeatureIdIsInstanced
    ? "a_instanceFeatureId_"
    : "a_featureId_";
  const name =
    feature instanceof ModelComponents.FeatureIdImplicitRange
      ? `a_implicit_${feature.positionalLabel}`
      : `${prefix}${feature.setIndex}`;
  const attribute = declare(name, "featureId");
  coordinates.push("@interpolate(flat) featureId: u32,");
  values.push(
    attribute === undefined ? "0xffffffffu," : `u32(input.${attribute.field}),`,
  );
  return {
    source: modelFeatureSource.replace(
      "MODEL_FEATURE_ID",
      "return input.featureId;",
    ),
  };
}

function addPlanarFill(
  resources,
  declare,
  textureCoordinate,
  bindings,
  coordinates,
  values,
) {
  const primitive = resources.runtimePrimitive.primitive;
  const material = primitive.material?.planarFill;
  if (material === undefined) {
    return undefined;
  }
  const feature = primitive.featureIds?.[0];
  const reader = feature?.textureReader;
  let featureId;
  if (reader !== undefined) {
    const coordinate = textureCoordinate(reader.texCoord ?? 0);
    if (coordinate !== undefined) {
      bindings.push(
        `@group(0) @binding(${planarFillFeatureBinding}) var planarFillFeatures: texture_2d<f32>;`,
        `@group(0) @binding(${planarFillFeatureBinding + 1}) var planarFillFeatureSampler: sampler;`,
      );
      const channels = Array.from(reader.channels, (channel, index) =>
        index === 0
          ? `bytes.${channel}`
          : `(bytes.${channel} << ${index * 8}u)`,
      );
      featureId = `
        let uv = (uniforms.planarFillTransform * vec4f(input.${coordinate}, 1.0, 0.0)).xy;
        let bytes = vec4u(round(textureSampleLevel(planarFillFeatures, planarFillFeatureSampler, vec2f(uv.x, 1.0 - uv.y), 0.0) * 255.0));
        return f32(${channels.join(" | ")}) + 1.0;`;
    }
  } else if (feature !== undefined) {
    const name =
      feature instanceof ModelComponents.FeatureIdImplicitRange
        ? `a_implicit_${feature.positionalLabel}`
        : `a_featureId_${feature.setIndex}`;
    const attribute = declare(name, "planarFillId");
    if (attribute !== undefined) {
      coordinates.push("@interpolate(flat) planarFillId: f32,");
      values.push(`f32(input.${attribute.field}),`);
      featureId = "return input.planarFillId + 1.0;";
    }
  }

  const behind = featureId !== undefined && material.behind;
  const writesId = featureId !== undefined && resources.planarFillIdPass;
  if (behind) {
    bindings.push(
      `@group(0) @binding(${planarFillIdBinding}) var planarFillIds: texture_2d<f32>;`,
    );
  }
  return {
    background: material.backgroundFill,
    reader: behind || writesId ? reader : undefined,
    behind,
    writesId,
    functions: `
      ${featureId === undefined ? "" : `fn getPlanarFillId(input: VertexOutput) -> f32 { ${featureId} }`}
      fn getPlanarFillDepth(input: VertexOutput) -> f32 {
        let depth = getDepth(input) * 0.9995;
        ${
          behind
            ? `let id = textureLoad(planarFillIds, vec2i(input.position.xy), 0).r;
        if id > 0.0 && abs(id - getPlanarFillId(input)) < 0.5 {
          return depth * 1.0002;
        }`
            : ""
        }
        return depth;
      }`,
  };
}

function addMetadataCoordinates(resources, textureCoordinate) {
  const structuralMetadata = resources.model.structuralMetadata;
  const byReader = new Map();
  for (const id of resources.runtimePrimitive.primitive.propertyTextureIds ??
    []) {
    const texture = structuralMetadata?.propertyTextures[id];
    for (const property of Object.values(texture?.properties ?? {})) {
      const reader = property.textureReader;
      const term = textureCoordinate(reader.texCoord ?? 0);
      if (term !== undefined) {
        byReader.set(reader, term);
      }
    }
  }
  return byReader;
}

function createMetadataPickProgram(shaderProgram, info, coordinates) {
  const reader = info.metadataProperty.textureReader;
  const coordinate = coordinates.get(reader);
  if (coordinate === undefined) {
    return undefined;
  }
  const key = JSON.stringify(["metadata", coordinate, reader.channels]);
  const components = Array.from(
    reader.channels,
    (channel) => `texel.${channel}`,
  );
  while (components.length < 4) {
    components.push("0.0");
  }
  const source = /* wgsl */ `
    @group(0) @binding(30) var metadataTexture: texture_2d<f32>;
    @group(0) @binding(31) var metadataSampler: sampler;

    @fragment fn pickMetadata(input: VertexOutput) -> FragmentOutput {
      rejectTransparentPick(input);
      let uv = (uniforms.metadataTransform * vec4f(input.${coordinate}, 1.0, 0.0)).xy;
      let texel = textureSampleLevel(metadataTexture, metadataSampler, vec2f(uv.x, 1.0 - uv.y), 0.0);
      return FragmentOutput(vec4f(${components.join(", ")}), getDepth(input));
    }
  `;
  return shaderProgram.getDerivedProgram(key, {
    fragmentShaderSource: `${shaderProgram.fragmentShaderSource}\n${source}`,
    fragmentShaderEntryPoint: "pickMetadata",
  });
}

function addModelImagery(
  resources,
  declare,
  bindings,
  coordinates,
  values,
  limits,
) {
  const textures = bindings.filter((binding) => binding.includes(": texture_"));
  const samplers = bindings.filter((binding) => binding.endsWith(": sampler;"));
  const capacity = Math.max(
    0,
    Math.min(
      limits.maxSampledTexturesPerShaderStage - textures.length,
      limits.maxSamplersPerShaderStage - samplers.length,
    ),
  );
  const inputs = resources.imageryInputs ?? [];
  const fields = new Map();
  const imagery = [];
  const samples = [];
  for (const input of inputs.slice(0, capacity)) {
    const set = input.imageryTexCoordAttributeSetIndex;
    let field = fields.get(set);
    if (field === undefined) {
      field = `imageryUv${set}`;
      if (declare(`a_imagery_texCoord_${set}`, field) === undefined) {
        continue;
      }
      coordinates.push(`${field}: vec2f,`);
      values.push(`input.${field},`);
      fields.set(set, field);
    }
    const index = imagery.length;
    const binding = firstImageryBinding + 2 * index;
    bindings.push(
      `@group(0) @binding(${binding}) var imagery${index}: texture_2d<f32>;`,
      `@group(0) @binding(${binding + 1}) var imagerySampler${index}: sampler;`,
    );
    imagery.push({ input, binding });
    samples.push(`color = sampleImageryLayer(color, imagery${index}, imagerySampler${index},
      uniforms.imageryLayers[${index}], vec3f(input.${field}, 0.0),
      input.position.x, uniforms.imageryOptions.x, 1.0);`);
  }
  if (imagery.length > 0) {
    samples.unshift("color = vec4f(linearToSrgb(color.rgb), color.a);");
    samples.push("color = vec4f(srgbToLinear(color.rgb), color.a);");
  }
  return { imagery, samples };
}

function shaderForModel(resources, limits) {
  const material = resources.runtimePrimitive.primitive.material;
  const metallicRoughness = material?.metallicRoughness;
  const specularGlossiness = material?.specularGlossiness;
  const readers = [
    specularGlossiness === undefined
      ? metallicRoughness?.baseColorTexture
      : specularGlossiness.diffuseTexture,
    specularGlossiness === undefined
      ? metallicRoughness?.metallicRoughnessTexture
      : undefined,
    material?.normalTexture,
    material?.occlusionTexture,
    material?.emissiveTexture,
  ];
  const attributes = ["@location(0) position: vec3f,"];
  const usedLocations = new Map([[0, 0]]);
  const attributeFields = new Map([[0, "position"]]);
  function declare(name, field) {
    const attribute = attributeLayout(resources, name);
    if (attribute !== undefined && !usedLocations.has(attribute.location)) {
      const location = usedLocations.size;
      usedLocations.set(attribute.location, location);
      attributeFields.set(attribute.location, field);
      attributes.push(`@location(${location}) ${field}: ${attribute.type},`);
    }
    return attribute === undefined
      ? undefined
      : { ...attribute, field: attributeFields.get(attribute.location) };
  }
  const pointCloudQuads = resources.primitiveType === PrimitiveType.POINTS;
  if (pointCloudQuads) {
    attributes.push("@builtin(vertex_index) corner: u32,");
  }
  const normal = declare("a_normalMC", "normal");
  const lightingModel = resources.model.customShader?.lightingModel;
  const lit =
    lightingModel === undefined
      ? resources.lightingOptions.lightingModel === LightingModel.PBR
      : lightingModel === LightingModel.PBR;
  const hasImageBasedLighting = lit;
  const color = declare("a_color_0", "color");
  const pickColor = declare("a_pickColor", "pickColor");
  const transforms = getInstanceTransforms(declare, resources);
  const customShader = resources.model.customShader;
  const customAttributes = {
    ...customShader?.usedVariablesVertex.attributeSet,
    ...customShader?.usedVariablesFragment.attributeSet,
  };
  const hasMaterialTangent =
    lit &&
    (material?.normalTexture !== undefined ||
      material?.clearcoat?.clearcoatNormalTexture !== undefined ||
      material?.anisotropy !== undefined) &&
    attributeLayout(resources, "a_tangentMC") !== undefined;
  const needsTangent =
    hasMaterialTangent ||
    ["tangentMC", "tangentEC", "bitangentMC", "bitangentEC"].some((name) =>
      Object.hasOwn(customAttributes, name),
    );
  const deformation = getVertexDeformation(
    resources,
    declare,
    normal,
    needsTangent,
  );
  const toEye = (name) =>
    transforms.normal === "NORMAL"
      ? `(uniforms.normal * vec4f(${name}, 0.0)).xyz`
      : transforms.normal.replace("NORMAL", name);

  const bindings = deformation.bindings;
  const coordinates = [];
  const values = [];
  if (hasMaterialTangent) {
    coordinates.push("materialTangent: vec4f,");
    values.push(`vec4f(${toEye("tangentMC")}, tangentSignMC),`);
  }
  const coordinateSets = new Map();
  function textureCoordinate(set) {
    if (coordinateSets.has(set)) {
      return coordinateSets.get(set);
    }
    const attribute = declare(`a_texCoord_${set}`, `uv${set}`);
    if (attribute === undefined) {
      return undefined;
    }
    const field = `materialUvSet${set}`;
    coordinates.push(`${field}: vec2f,`);
    values.push(`input.${attribute.field},`);
    coordinateSets.set(set, field);
    return field;
  }
  const activeTextures = [];
  let baseColorSource = "";
  const lightingSource = [];
  for (const [index, texture] of materialTextures.entries()) {
    const reader = readers[index];
    const uniform =
      index === 0 && specularGlossiness !== undefined
        ? "u_diffuseTexture"
        : texture.uniform;
    if (
      reader === undefined ||
      resources.uniformMap[uniform] === undefined ||
      (index !== 0 && !lit)
    ) {
      continue;
    }
    const coordinate = textureCoordinate(reader.texCoord ?? 0);
    if (coordinate === undefined) {
      continue;
    }
    const { name } = texture;
    bindings.push(
      `@group(0) @binding(${2 * index + 1}) var ${name}Image: texture_2d<f32>;`,
      `@group(0) @binding(${2 * index + 2}) var ${name}Sampler: sampler;`,
    );
    const uv = `${name}Uv`;
    const sample = `textureSample(${name}Image, ${name}Sampler, vec2f(${uv}.x, 1.0 - ${uv}.y))`;
    const source = `let ${uv} = (uniforms.uvTransforms[${activeTextures.length}] * vec4f(input.${coordinate}, 1.0, 0.0)).xy;\n${texture.source(sample, uv)}`;
    if (index === 0) {
      baseColorSource = source;
    } else {
      lightingSource.push(source);
    }
    activeTextures.push({ index, uniform });
  }

  const constantColor = resources.attributes.find(
    (attribute) =>
      attribute.index === resources.shaderBuilder.attributeLocations.a_color_0,
  )?.value;
  let vertexColor = "uniforms.vertexColor";
  if (color !== undefined) {
    vertexColor =
      color.components === 3 ? "vec4f(input.color, 1.0)" : "input.color";
  }
  const pointStyle = pointCloudQuads
    ? PointCloudStylingPipelineStage.createWebGPUStyle(
        resources,
        declare,
        vertexColor,
      )
    : undefined;
  const hasEdges = resources.edgeGeometry !== undefined;
  if (hasEdges) {
    bindings.push(
      "@group(0) @binding(11) var edgeColorTexture: texture_2d<f32>;",
      "@group(0) @binding(12) var edgeIdTexture: texture_2d<f32>;",
      "@group(0) @binding(13) var edgeDepthTexture: texture_2d<f32>;",
    );
  }
  const edgeFeature = resources.runtimePrimitive.primitive.featureIds?.[0];
  const edgeFeatureAttribute =
    hasEdges && edgeFeature?.setIndex !== undefined
      ? declare(`a_featureId_${edgeFeature.setIndex}`, "edgeFeatureId")
      : undefined;
  if (edgeFeatureAttribute !== undefined) {
    coordinates.push("@interpolate(flat) edgeFeatureId: u32,");
    values.push(`u32(input.${edgeFeatureAttribute.field}) + 1u,`);
  }
  const outline = declare("a_outlineCoordinates", "outline");
  if (outline !== undefined) {
    bindings.push(
      "@group(0) @binding(14) var outlineTexture: texture_2d<f32>;",
      "@group(0) @binding(15) var outlineSampler: sampler;",
    );
    coordinates.push("outline: vec3f,");
    values.push("input.outline,");
  }
  const hasClippingPlanes =
    resources.uniformMap.model_clippingPlanes !== undefined;
  if (hasClippingPlanes) {
    bindings.push(
      "@group(0) @binding(18) var modelClippingPlanes: texture_2d<f32>;",
    );
  }
  const hasClippingPolygons =
    resources.uniformMap.u_clippingRectangleInverseSize !== undefined;
  if (hasClippingPolygons) {
    bindings.push(
      "@group(0) @binding(23) var polygonEdges: texture_2d<f32>;",
      "@group(0) @binding(24) var polygonIndices: texture_2d<f32>;",
      "@group(0) @binding(25) var polygonGrid: texture_2d<f32>;",
    );
    coordinates.push("clippingUv: vec2f,");
    values.push("modelClippingUv(positionEC),");
  }
  if (hasImageBasedLighting) {
    bindings.push(
      "@group(0) @binding(19) var environmentMap: texture_cube<f32>;",
      "@group(0) @binding(20) var environmentSampler: sampler;",
      "@group(0) @binding(21) var brdfLut: texture_2d<f32>;",
      "@group(0) @binding(22) var brdfSampler: sampler;",
    );
  }
  const modelFeature = addModelFeature(
    resources,
    declare,
    textureCoordinate,
    bindings,
    coordinates,
    values,
  );
  const planarFill = addPlanarFill(
    resources,
    declare,
    textureCoordinate,
    bindings,
    coordinates,
    values,
  );
  const metadataCoordinates = addMetadataCoordinates(
    resources,
    textureCoordinate,
  );
  const vectorData = resources.model._vectorData;
  const drapedVectors =
    resources.uniformMap.u_vectorCameraUv === undefined
      ? undefined
      : createDrapedVectorShader(
          vectorData.hasPolygons,
          vectorData.hasPolylines,
          32,
        );
  if (drapedVectors !== undefined) {
    for (const entry of drapedVectors.entries) {
      bindings.push(
        `@group(0) @binding(${entry.binding}) var ${entry.name}: texture_2d<f32>;`,
      );
    }
    coordinates.push(`drapedVectorUv: vec2f,`);
    values.push(
      "uniforms.vectorUvTransform.xy + eyeToGeodeticDelta(positionEC, uniforms.geodeticEyeToEnu, uniforms.geodeticEye.xyz, uniforms.geodeticCurvature.xy).xy * uniforms.vectorUvTransform.zw,",
    );
  }
  const { imagery, samples } = addModelImagery(
    resources,
    declare,
    bindings,
    coordinates,
    values,
    limits,
  );
  const materialExtras = createModelMaterialExtensions(
    resources,
    textureCoordinate,
    firstImageryBinding + 2 * imagery.length,
    lit,
  );
  const custom = createModelCustomShader(
    resources,
    declare,
    coordinates,
    values,
    materialExtras.nextBinding,
    metadataCoordinates,
    pointCloudQuads,
    toEye,
  );
  const hasFog = resources.uniformMap.u_isInFog !== undefined;
  const usesInverseView =
    hasFog || custom?.usesWorldPosition || pointStyle?.usesWorldPosition;
  const optionalUniforms = [];
  let imageryOffset = modelUniformFloats;
  function addUniforms(fields, size) {
    const offset = imageryOffset;
    optionalUniforms.push(fields);
    imageryOffset += size;
    return offset;
  }
  const hasVerticalExaggeration =
    resources.uniformMap.u_verticalExaggerationAndRelativeHeight !== undefined;
  const uniformOffsets = {
    uv:
      activeTextures.length === 0
        ? undefined
        : addUniforms(
            `uvTransforms: array<mat4x4f, ${activeTextures.length}>,`,
            16 * activeTextures.length,
          ),
    clipping: hasClippingPlanes
      ? addUniforms(
          "clippingPlanesMatrix: mat4x4f, clippingEdgeStyle: vec4f, clippingParameters: vec4f,",
          24,
        )
      : undefined,
    ibl: hasImageBasedLighting
      ? addUniforms(
          "iblReference: mat4x4f, iblFactors: vec4f, iblCoefficients: array<vec4f, 9>,",
          56,
        )
      : undefined,
    geodetic:
      hasClippingPolygons ||
      drapedVectors !== undefined ||
      hasVerticalExaggeration
        ? addUniforms(
            "geodeticEyeToEnu: mat4x4f, geodeticEye: vec4f, clippingUvTransform: vec4f, geodeticCurvature: vec4f,",
            28,
          )
        : undefined,
    verticalExaggeration: hasVerticalExaggeration
      ? addUniforms("verticalExaggeration: vec4f,", 4)
      : undefined,
    feature:
      modelFeature === undefined
        ? undefined
        : addUniforms("featureOptions: vec4u,", 4),
    featureTransform:
      modelFeature?.uniform === undefined
        ? undefined
        : addUniforms("featureTransform: mat4x4f,", 16),
    metadata:
      metadataCoordinates.size === 0
        ? undefined
        : addUniforms("metadataTransform: mat4x4f,", 16),
    vectors:
      drapedVectors === undefined
        ? undefined
        : addUniforms(
            "vectorOptions: vec4f, vectorProjection: vec4f, vectorUvTransform: vec4f,",
            12,
          ),
  };
  const source =
    `${imageryLayer}\n${modelMicrofacet}\n${atmosphereCommon}\n${modelSource}`
      .replace("MODEL_OPTIONAL_UNIFORMS", optionalUniforms.join("\n  "))
      .replace(
        "MODEL_IMAGERY_UNIFORMS",
        imagery.length === 0
          ? ""
          : `imageryLayers: array<ImageryLayer, ${imagery.length}>,`,
      )
      .replace(
        "MODEL_INVERSE_VIEW_UNIFORM",
        usesInverseView ? "inverseView: mat4x4f," : "",
      )
      .replace("MODEL_ATTRIBUTES", attributes.join("\n  "))
      .replace("MODEL_DEFORMATION", deformation.code)
      .replace("MODEL_CUSTOM_SHADER", custom?.source ?? "")
      .replace("MODEL_CUSTOM_VERTEX", custom?.vertexCall ?? "")
      .replace("MODEL_CUSTOM_FRAGMENT", custom?.fragmentCall ?? "")
      .replace(
        "MODEL_ATMOSPHERE_UNIFORMS",
        hasFog
          ? `fog: vec4f,
           atmosphereRayleigh: vec4f,
           atmosphereMie: vec4f,
           atmosphereLighting: vec4f,
           atmosphereShift: vec4f,
           atmosphereSettings: vec4f,`
          : "",
      )
      .replace(
        "PLANAR_FILL_UNIFORMS",
        planarFill === undefined
          ? ""
          : "planarFillBackground: vec4f, planarFillOptions: vec4f, planarFillTransform: mat4x4f,",
      )
      .replace("PLANAR_FILL_FUNCTIONS", planarFill?.functions ?? "")
      .replace(
        "PLANAR_FILL_ID_PASS",
        planarFill?.writesId
          ? `if uniforms.planarFillOptions.x != 0.0 {
               return FragmentOutput(vec4f(getPlanarFillId(input), 0.0, 0.0, 1.0), getDepth(input));
             }`
          : "",
      )
      .replace(
        "PLANAR_FILL_BACKGROUND",
        planarFill?.background ? "shaded = uniforms.planarFillBackground;" : "",
      )
      .replace(
        "MODEL_COLOR_DEPTH",
        planarFill === undefined
          ? "getDepth(input)"
          : "getPlanarFillDepth(input)",
      )
      .replace("MODEL_ATMOSPHERE_FUNCTION", hasFog ? modelAtmosphere : "")
      .replace(
        "MODEL_FOG",
        hasFog
          ? "shaded = vec4f(applyModelFog(input.positionEC, shaded.rgb), shaded.a);"
          : "",
      )
      .replace(
        "MODEL_FACE_NORMAL",
        material?.doubleSided ? "select(-1.0, 1.0, facing)" : "1.0",
      )
      .replace("POINT_STYLE_FUNCTIONS", pointStyle?.source ?? "")
      .replace(
        "POINT_STYLE_SHOW",
        pointStyle?.show === undefined
          ? ""
          : `if !${pointStyle.show} { clip = vec4f(2.0, 2.0, 0.0, 1.0); }`,
      )
      .replace("MODEL_MATERIAL_EXTENSIONS", materialExtras.source)
      .replace(
        "MODEL_AUTHORED_TANGENT_FUNCTION",
        hasMaterialTangent
          ? `fn authoredTangentFrame(input: VertexOutput, normal: vec3f) -> mat3x3f {
               let faceSign = select(-1.0, 1.0, dot(normal, input.normalEC) > 0.0);
               let tangent = input.materialTangent.xyz;
               let direction = normalize(tangent - normal * dot(normal, tangent)) * faceSign;
               let bitangent = cross(normal, direction) * input.materialTangent.w * faceSign;
               return mat3x3f(direction, bitangent, normal);
             }`
          : "",
      )
      .replace(
        "MODEL_AUTHORED_NORMAL_MAP",
        hasMaterialTangent
          ? `return normalize(authoredTangentFrame(input, normal) *
               vec3f(mapNormal.xy * uniforms.colorOptions.y, mapNormal.z));`
          : "",
      )
      .replace(
        "MODEL_AUTHORED_EXTENSION_TANGENT",
        hasMaterialTangent ? "return authoredTangentFrame(input, normal);" : "",
      )
      .replace(
        "SAMPLE_MODEL_MATERIAL_EXTENSIONS",
        materialExtras.enabled
          ? "sampleMaterialExtensions(input, geometryNormal, &material);"
          : "",
      )
      .replaceAll(
        "USE_SPECULAR_GLOSSINESS",
        String(Boolean(materialExtras.usesGlossiness)),
      )
      .replace(
        "MODEL_UNLIT_COLOR",
        custom?.hasFragment ? "baseColor + material.emissive" : "baseColor",
      )
      .replace(
        "MODEL_COVERAGE",
        custom?.hasFragment
          ? "vec4f(0.0, 0.0, 0.0, getModelMaterial(input, true).alpha)"
          : "getBaseColor(input)",
      )
      .replace("MODEL_POSITIONS", transforms.positions)
      .replace(
        "MODEL_EXAGGERATION_FUNCTION",
        hasVerticalExaggeration ? exaggerateModelHeight : "",
      )
      .replace(
        "MODEL_EXAGGERATION",
        hasVerticalExaggeration
          ? `if uniforms.verticalExaggeration.x != 1.0 {
             positionEC = exaggerateModelHeight(
               positionEC, uniforms.geodeticEyeToEnu, uniforms.geodeticCurvature.xy,
               uniforms.geodeticEye.z, uniforms.verticalExaggeration.xy,
             );
             clip = uniforms.projection * vec4f(positionEC, 1.0);
           }`
          : "",
      )
      .replace(
        "MODEL_INSTANCE_UNIFORMS",
        [
          transforms.usesLegacyMatrices
            ? "instancedModelView: mat4x4f, instanceNodeTransform: mat4x4f,"
            : "",
          transforms.usesProjectedMatrix
            ? "instancedModelView2D: mat4x4f,"
            : "",
        ].join("\n  "),
      )
      .replace(
        "POINT_CLOUD_POSITION",
        pointCloudQuads
          ? `
          let corners = array<vec2f, 4>(
            vec2f(1.0, -1.0), vec2f(1.0, 1.0),
            vec2f(-1.0, -1.0), vec2f(-1.0, 1.0),
          );
          let corner = input.corner & 3u;
          let viewDepth = max(0.0001, -positionEC.z);
          let attenuated = uniforms.pointParameters.y * uniforms.pointParameters.z / viewDepth;
          let size = select(
            uniforms.pointParameters.w,
            max(1.0, min(uniforms.pointParameters.x, attenuated)),
            uniforms.pointViewport.w != 0.0,
          );
          let pointSize = select(${pointStyle?.size ?? "size"}, customPointSize, customPointSize > 0.0);
          clip = vec4f(clip.xy + corners[corner] * pointSize * uniforms.pointViewport.xy * clip.w, clip.zw);`
          : "",
      )
      .replace(
        "MODEL_NORMAL",
        normal === undefined ? "vec3f(0.0, 0.0, 1.0)" : toEye("normalMC"),
      )
      .replace(
        "MODEL_SILHOUETTE",
        normal === undefined
          ? ""
          : `let normalInView = normalize(normalEC);
           let projected = normalInView.xy * vec2f(uniforms.projection[0].x, uniforms.projection[1].y);
           clip = vec4f(clip.xy + projected * clip.w * uniforms.silhouetteOptions.x, clip.zw);`,
      )
      .replace(
        "MODEL_PICK_COLOR",
        pickColor === undefined ? "uniforms.pickColor" : "input.pickColor",
      )
      .replace("MODEL_COLOR", pointStyle?.color ?? vertexColor)
      .replace(
        "MODEL_SHADING",
        pointStyle?.color !== undefined && lit
          ? "base.rgb * shade(input, vec3f(1.0), material)"
          : "shade(input, base.rgb, material)",
      )
      .replace(
        "MODEL_COLOR_ENCODING",
        pointStyle?.color === undefined
          ? `if uniforms.renderOptions.z == 0.0 {
            ${lit ? "color = toneMap(color);" : ""}
            color = linearToSrgb(color);
          }`
          : `if uniforms.renderOptions.z != 0.0 {
            color = pow(color, vec3f(uniforms.renderOptions.y));
          }`,
      )
      .replace(
        "TEXTURE_COORDINATES",
        coordinates
          .map((field, index) => `@location(${index + 5}) ${field}`)
          .join("\n  "),
      )
      .replace("TEXTURE_VALUES", values.join("\n    "))
      .replace("TEXTURE_BINDINGS", bindings.join("\n"))
      .replace("SAMPLE_BASE_COLOR", baseColorSource)
      .replace("SAMPLE_MODEL_IMAGERY", samples.join("\n  "))
      .replace("SAMPLE_LIGHTING_TEXTURES", lightingSource.join("\n  "))
      .replace(
        "IMAGE_BASED_LIGHTING_FUNCTION",
        hasImageBasedLighting ? imageBasedLightingSource : "",
      )
      .replace(
        "IMAGE_BASED_LIGHTING",
        hasImageBasedLighting
          ? "evaluateImageBasedLighting(normal, view, f0, roughness, diffuseColor, material.specularWeight)"
          : "vec3f(0.0)",
      )
      .replace(
        "COAT_ENVIRONMENT",
        hasImageBasedLighting
          ? "evaluateImageBasedLighting(coatNormal, view, vec3f(0.04), coatRoughness, vec3f(0.0), 1.0) * material.occlusion"
          : "vec3f(0.0)",
      )
      .replace(
        "CLIPPING_PLANES_FUNCTION",
        hasClippingPlanes ? clippingPlanesShader : "",
      )
      .replace(
        "GEODETIC_COORDINATES_FUNCTION",
        hasClippingPolygons || drapedVectors !== undefined
          ? `${eyeToGeodeticDelta}\n${vectorGrid}`
          : "",
      )
      .replace(
        "CLIPPING_POLYGONS_FUNCTION",
        hasClippingPolygons
          ? `${vectorClipping}\n${modelClippingPolygons}`
          : "",
      )
      .replace("DRAPED_VECTOR_FUNCTIONS", drapedVectors?.source ?? "")
      .replace(
        "SHADE_DRAPED_VECTORS",
        drapedVectors === undefined
          ? ""
          : "shaded = drapeVectorLayer(input.drapedVectorUv, input.positionEC, shaded).color;",
      )
      .replaceAll(
        "PICK_DRAPED_VECTORS",
        drapedVectors === undefined
          ? ""
          : `let draped = drapeVectorLayer(input.drapedVectorUv, input.positionEC, vec4f(0.0));
           color = drapedVectorPickColor(draped, color);`,
      )
      .replaceAll(
        "CLIP_POLYGON",
        hasClippingPolygons ? "clipModelPolygon(input);" : "",
      )
      .replace("MODEL_FEATURE_FUNCTIONS", modelFeature?.source ?? "")
      .replace(
        "APPLY_FEATURE_STYLE",
        modelFeature === undefined
          ? "let featureStyle = vec4f(1.0);"
          : `let featureStyle = getFeatureStyle(input);
           matchFeaturePass(featureStyle);`,
      )
      .replace(
        "MODEL_FEATURE_ALPHA",
        modelFeature === undefined ? "1.0" : "getFeatureStyle(input).a",
      )
      .replaceAll(
        "MODEL_FEATURE_PICK",
        modelFeature === undefined
          ? "input.pickColor"
          : "getFeaturePickColor(input)",
      )
      .replace(
        "CLIP_DISTANCE",
        hasClippingPlanes
          ? `return clipAgainstPlanes(
             modelClippingPlanes, uniforms.clippingPlanesMatrix,
             u32(uniforms.clippingParameters.x), uniforms.clippingParameters.y != 0.0, positionEC,
           );`
          : "return 0.0;",
      )
      .replace(
        "COMPOSITE_CLIPPING_EDGE",
        hasClippingPlanes
          ? `let eyeScale = select(-input.positionEC.z, 1.0, uniforms.projection[3].w == 1.0);
  let pixelSize = max(uniforms.clippingParameters.z, uniforms.clippingParameters.w) * eyeScale;
  if clipDistance > 0.0 && clipDistance < pixelSize * uniforms.clippingEdgeStyle.a {
    shaded = vec4f(uniforms.clippingEdgeStyle.rgb, 1.0);
  }`
          : "",
      )
      .replace(
        "COMPOSITE_OUTLINE",
        outline === undefined
          ? ""
          : `
          let x = textureSample(outlineTexture, outlineSampler, vec2f(input.outline.x, 0.5)).r;
          let y = textureSample(outlineTexture, outlineSampler, vec2f(input.outline.y, 0.5)).r;
          let z = textureSample(outlineTexture, outlineSampler, vec2f(input.outline.z, 0.5)).r;
          let intensity = max(x, max(y, z)) * uniforms.outlineColor.a;
          color = mix(color, uniforms.outlineColor.rgb, intensity);`,
      )
      .replace(
        "COMPOSITE_EDGES",
        hasEdges
          ? `
          let texel = vec2i(input.position.xy);
          let packed = textureLoad(edgeDepthTexture, texel, 0);
          let edgeDepth = dot(packed, vec4f(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0));
          let threshold = max(0.000015, fwidth(input.position.z) * 1.5);
          let edgeInfo = textureLoad(edgeIdTexture, texel, 0);
          ${
            edgeFeatureAttribute === undefined
              ? ""
              : `
          let bytes = vec3u(round(edgeInfo.gba * 255.0));
          let edgeId = bytes.r | (bytes.g << 8u) | (bytes.b << 16u);`
          }
          if edgeInfo.r > 0.0 && abs(edgeDepth - input.position.z) < threshold
              ${edgeFeatureAttribute === undefined ? "" : "&& (edgeId == 0u || edgeId == input.edgeFeatureId)"} {
            shaded = textureLoad(edgeColorTexture, texel, 0);
          }`
          : "",
      );
  return {
    source,
    hasNormal: normal !== undefined,
    uniformOffsets,
    imageryOffset,
    usesModelViewProjection: transforms.usesModelViewProjection,
    usesModelView: transforms.usesModelView,
    usesNormalMatrix:
      !transforms.usesLegacyMatrices && (normal !== undefined || needsTangent),
    usedLocations,
    hasEdges,
    hasOutline: outline !== undefined,
    constantColor,
    pointCloudQuads,
    pointStyle,
    hasMorphs: deformation.hasMorphs,
    hasSkin: deformation.hasSkin,
    hasClippingPlanes,
    hasClippingPolygons,
    hasVerticalExaggeration,
    hasFog,
    usesInverseView,
    usesLegacyMatrices: transforms.usesLegacyMatrices,
    usesProjectedMatrix: transforms.usesProjectedMatrix,
    hasImageBasedLighting,
    modelFeature,
    metadataCoordinates,
    planarFill,
    drapedVectors,
    imagery,
    custom,
    materialExtras,
    lit,
    activeTextures,
    material,
  };
}

function bindStorageBuffer(context, entries, binding, typedArray) {
  entries.push({
    binding,
    resource: context.allocateStorageBuffer(typedArray),
  });
}

function bindImageBasedLighting(context, model, values, offset, entries) {
  const state = context.uniformState;
  const lighting = model.imageBasedLighting;
  const manager = model.environmentMapManager;
  const customMap = lighting.specularEnvironmentCubeMap;
  const dynamicMap =
    lighting.specularEnvironmentMaps === undefined
      ? manager.radianceCubeMap
      : undefined;
  const specularMap =
    customMap?.texture ?? dynamicMap ?? state.specularEnvironmentMaps;
  const coefficients =
    lighting.sphericalHarmonicCoefficients ??
    (state.sphericalHarmonicCoefficients.length === 9
      ? state.sphericalHarmonicCoefficients
      : manager.sphericalHarmonicCoefficients);
  const factor = lighting.imageBasedLightingFactor;

  Matrix4.pack(
    Matrix4.fromRotationTranslation(
      model._iblReferenceFrameMatrix,
      Cartesian3.ZERO,
      normalScratch,
    ),
    values,
    offset,
  );
  values[offset + 16] = factor.x;
  values[offset + 17] = factor.y;
  values[offset + 18] =
    (customMap?.texture === undefined
      ? undefined
      : customMap.maximumMipmapLevel) ??
    (dynamicMap === undefined ? undefined : manager.maximumMipmapLevel - 1) ??
    state.specularEnvironmentMapsMaximumLOD ??
    0;
  values[offset + 19] = specularMap === undefined ? 0 : 1;
  for (let index = 0; index < 9; index++) {
    Cartesian3.pack(
      coefficients?.[index] ?? Cartesian3.ZERO,
      values,
      offset + 20 + index * 4,
    );
  }

  const environment = specularMap ?? context.defaultCubeMap;
  const lut = state.brdfLut ?? context.defaultTexture;
  entries.push(
    { binding: 19, resource: environment.view },
    { binding: 20, resource: environment.gpuSampler },
    { binding: 21, resource: lut.view },
    { binding: 22, resource: lut.gpuSampler },
  );
}

function createBindings(options, frameState) {
  const {
    hasNormal,
    uniformOffsets,
    imageryOffset,
    usesModelViewProjection,
    usesModelView,
    usesNormalMatrix,
    hasEdges,
    hasOutline,
    activeTextures,
    material,
    constantColor,
    pointCloudQuads,
    pointStyle,
    hasMorphs,
    hasSkin,
    hasClippingPlanes,
    hasClippingPolygons,
    hasVerticalExaggeration,
    hasFog,
    usesInverseView,
    usesLegacyMatrices,
    usesProjectedMatrix,
    hasImageBasedLighting,
    modelFeature,
    planarFill,
    drapedVectors,
    imagery,
    custom,
    materialExtras,
    lit,
  } = options;
  const inverseViewOffset =
    imageryOffset + imageryUniformFloats * imagery.length;
  const renderOptionsOffset = inverseViewOffset + (usesInverseView ? 16 : 0);
  const fogOffset = renderOptionsOffset + 4;
  const planarFillOffset = fogOffset + (hasFog ? 24 : 0);
  const instanceOffset = planarFillOffset + (planarFill === undefined ? 0 : 24);
  const projectedOffset = instanceOffset + (usesLegacyMatrices ? 32 : 0);
  const values = new Float32Array(
    projectedOffset + (usesProjectedMatrix ? 16 : 0),
  );
  const unsignedValues = new Uint32Array(values.buffer);
  let morphWeightValues;
  return function bindModel(command, context, nearestSamplers) {
    const state = context.uniformState;
    const uniforms = command.uniformMap;
    if (usesModelViewProjection) {
      Matrix4.pack(state.modelViewProjection, values, 0);
    }
    if (usesModelView) {
      Matrix4.pack(state.modelView, values, 16);
    }
    if (usesInverseView) {
      Matrix4.pack(state.inverseView, values, inverseViewOffset);
    }
    if (usesNormalMatrix) {
      Matrix4.pack(
        Matrix4.fromRotationTranslation(
          state.normal,
          Cartesian3.ZERO,
          normalScratch,
        ),
        values,
        32,
      );
    }
    Cartesian4.pack(
      uniforms.u_diffuseFactor?.() ??
        material?.specularGlossiness?.diffuseFactor ??
        uniforms.u_baseColorFactor?.() ??
        white,
      values,
      48,
    );
    Color.pack(uniforms.czm_pickColor?.() ?? Color.TRANSPARENT, values, 52);
    if (lit || custom !== undefined) {
      Cartesian3.pack(state.lightDirectionEC, values, 56);
      Cartesian3.pack(
        uniforms.model_lightColorHdr?.() ?? state.lightColorHdr,
        values,
        60,
      );
    }
    values[renderOptionsOffset + 1] = state.gamma;
    values[renderOptionsOffset + 2] = frameState.highDynamicRange ? 1 : 0;
    values[renderOptionsOffset + 3] =
      uniforms.model_color === undefined ? 0 : 1;
    values[64] = uniforms.u_metallicFactor?.() ?? 1;
    values[65] = uniforms.u_roughnessFactor?.() ?? 1;
    values[66] = uniforms.u_alphaCutoff?.() ?? 0;
    values[67] = lit ? 0 : 1;
    Cartesian3.pack(
      uniforms.u_emissiveFactor?.() ?? Cartesian3.ZERO,
      values,
      68,
    );
    const strength =
      uniforms.u_emissiveStrength?.() ??
      material?.emissiveStrength?.emissiveStrength ??
      1.0;
    values[68] *= strength;
    values[69] *= strength;
    values[70] *= strength;
    values[72] = state.currentFrustum.x;
    values[73] = state.farDepthFromNearPlusOne;
    values[74] = state.oneOverLog2FarDepthFromNearPlusOne;
    values[75] = frameState.useLogDepth ? 1 : 0;
    Color.pack(uniforms.model_color?.() ?? Color.WHITE, values, 76);
    values[80] = uniforms.model_colorBlend?.() ?? 0;
    values[81] = uniforms.u_normalTextureScale?.() ?? 1;
    values[82] =
      uniforms.u_occlusionTextureScale?.() ??
      material?.occlusionTexture?.scale ??
      1;
    values[83] =
      material?.alphaMode === "BLEND" ||
      pointStyle?.translucent ||
      (custom?.hasFragment && command.pass === Pass.TRANSLUCENT)
        ? 0
        : 1;
    Matrix4.pack(state.projection, values, 84);
    if (usesLegacyMatrices) {
      Matrix4.pack(
        uniforms.u_instance_modifiedModelView?.() ?? Matrix4.IDENTITY,
        values,
        instanceOffset,
      );
      Matrix4.pack(
        uniforms.u_instance_nodeTransform?.() ?? Matrix4.IDENTITY,
        values,
        instanceOffset + 16,
      );
    }
    if (usesProjectedMatrix) {
      Matrix4.pack(
        uniforms.u_modelView2D?.() ?? Matrix4.IDENTITY,
        values,
        projectedOffset,
      );
    }
    const entryPoint = command.shaderProgram.fragmentShaderEntryPoint;
    const coverageOnly =
      entryPoint === "pick" ||
      entryPoint === "pickMetadata" ||
      entryPoint === "snap" ||
      entryPoint === "castShadow" ||
      entryPoint === "castPointShadow";
    const inFog =
      hasFog &&
      !coverageOnly &&
      frameState.atmosphere !== undefined &&
      uniforms.u_isInFog();
    if (hasFog) {
      values[fogOffset] = inFog ? 1.0 : 0.0;
    }
    if (inFog) {
      values[fogOffset + 1] = state.fogDensity;
      values[fogOffset + 2] = state.fogVisualDensityScalar;
      values[fogOffset + 3] = state.fogMinimumBrightness;
      Cartesian3.pack(
        state.atmosphereRayleighCoefficient,
        values,
        fogOffset + 4,
      );
      values[fogOffset + 7] = state.atmosphereRayleighScaleHeight;
      Cartesian3.pack(state.atmosphereMieCoefficient, values, fogOffset + 8);
      values[fogOffset + 11] = state.atmosphereMieScaleHeight;
      const dynamicLighting = state.atmosphereDynamicLighting;
      const light =
        dynamicLighting === DynamicAtmosphereLightingType.SUNLIGHT
          ? state.sunDirectionWC
          : state.lightDirectionWC;
      Cartesian3.pack(light, values, fogOffset + 12);
      values[fogOffset + 15] = dynamicLighting;
      Cartesian3.pack(state.atmosphereHsbShift, values, fogOffset + 16);
      values[fogOffset + 19] = state.atmosphereLightIntensity;
      values[fogOffset + 20] = state.atmosphereMieAnisotropy;
    }
    const entries = [];
    if (planarFill !== undefined && !coverageOnly) {
      Color.pack(state.backgroundColor, values, planarFillOffset);
      values[planarFillOffset + 4] = Number(
        uniforms.u_isPlanarFillIdPass?.() ?? false,
      );
      if (planarFill.behind) {
        entries.push({
          binding: planarFillIdBinding,
          resource: (state.planarFillIdTexture ?? context.defaultTexture).view,
        });
      }
      const reader = planarFill.reader;
      if (reader !== undefined) {
        Matrix4.pack(
          Matrix4.fromRotationTranslation(
            reader.transform ?? Matrix3.IDENTITY,
            Cartesian3.ZERO,
            uvTransformScratch,
          ),
          values,
          planarFillOffset + 8,
        );
        const texture = reader.texture ?? context.defaultTexture;
        entries.push(
          { binding: planarFillFeatureBinding, resource: texture.view },
          {
            binding: planarFillFeatureBinding + 1,
            resource: texture.gpuSampler,
          },
        );
      }
    }
    for (let slot = 0; slot < activeTextures.length; slot++) {
      const { index, uniform } = activeTextures[slot];
      if (coverageOnly && index !== 0 && !custom?.hasFragment) {
        continue;
      }
      const transform = uniforms[`${uniform}Transform`]?.() ?? Matrix3.IDENTITY;
      Matrix4.pack(
        Matrix4.fromRotationTranslation(
          transform,
          Cartesian3.ZERO,
          uvTransformScratch,
        ),
        values,
        uniformOffsets.uv + slot * 16,
      );
      const image = uniforms[uniform]();
      entries.push(
        { binding: 2 * index + 1, resource: image.view },
        { binding: 2 * index + 2, resource: image.gpuSampler },
      );
    }
    if (hasEdges && !coverageOnly) {
      const displayEdges =
        command.owner.edgeDisplayMode === EdgeDisplayMode.SURFACES_AND_EDGES;
      const edgeTextures = [
        state.edgeColorTexture,
        state.edgeIdTexture,
        state.edgeDepthTexture,
      ];
      for (const [index, texture] of edgeTextures.entries()) {
        const image =
          displayEdges && texture !== undefined
            ? texture
            : context.defaultTexture;
        entries.push({ binding: 11 + index, resource: image.view });
      }
    }
    if (hasOutline && !coverageOnly) {
      const image = uniforms.model_outlineTexture();
      entries.push(
        { binding: 14, resource: image.view },
        { binding: 15, resource: image.gpuSampler },
      );
      const color = uniforms.model_showOutline()
        ? uniforms.model_outlineColor()
        : Color.TRANSPARENT;
      Color.pack(color, values, 100);
    }
    if (hasImageBasedLighting && !coverageOnly) {
      bindImageBasedLighting(
        context,
        command.owner,
        values,
        uniformOffsets.ibl,
        entries,
      );
    }
    if (constantColor === undefined) {
      values.fill(1.0, 104, 108);
    } else if (
      Array.isArray(constantColor) ||
      ArrayBuffer.isView(constantColor)
    ) {
      values.set(constantColor, 104);
      if (constantColor.length === 3) {
        values[107] = 1.0;
      }
    } else {
      values[104] = constantColor.x;
      values[105] = constantColor.y;
      values[106] = constantColor.z;
      values[107] = constantColor.w ?? 1.0;
    }
    if (pointCloudQuads) {
      const shading = command.owner.pointCloudShading;
      const parameters =
        uniforms.model_pointCloudParameters?.() ?? Cartesian4.ZERO;
      Cartesian4.pack(parameters, values, 108);
      values[110] = Math.min(parameters.z, 1e20);
      values[111] = uniforms.u_pointDiameter?.() ?? 1;
      values[renderOptionsOffset] = parameters.w;
      values[112] = 1.0 / state.viewport.width;
      values[113] = 1.0 / state.viewport.height;
      values[114] = shading?.backFaceCulling && hasNormal ? 1.0 : 0.0;
      values[115] = shading?.attenuation ? 1.0 : 0.0;
    }
    if (hasMorphs) {
      const weights = uniforms.u_morphWeights();
      if (morphWeightValues?.length !== weights.length) {
        morphWeightValues = new Float32Array(weights.length);
      }
      morphWeightValues.set(weights);
      bindStorageBuffer(context, entries, 16, morphWeightValues);
    }
    if (hasSkin) {
      const matrices = uniforms.u_jointMatrices();
      const data = new Float32Array(matrices.length * 16);
      for (const [index, matrix] of matrices.entries()) {
        Matrix4.pack(matrix, data, index * 16);
      }
      bindStorageBuffer(context, entries, 17, data);
    }
    if (hasClippingPlanes) {
      const clippingPlanes = command.owner.clippingPlanes;
      Matrix4.pack(
        uniforms.model_clippingPlanesMatrix(),
        values,
        uniformOffsets.clipping,
      );
      Color.pack(
        uniforms.model_clippingPlanesEdgeStyle(),
        values,
        uniformOffsets.clipping + 16,
      );
      values[uniformOffsets.clipping + 20] = clippingPlanes.length;
      values[uniformOffsets.clipping + 21] = clippingPlanes.unionClippingRegions
        ? 1.0
        : 0.0;
      values[uniformOffsets.clipping + 22] =
        (2.0 * state.pixelRatio) /
        (Math.abs(state.projection[0]) * context.drawingBufferWidth);
      values[uniformOffsets.clipping + 23] =
        (2.0 * state.pixelRatio) /
        (Math.abs(state.projection[5]) * context.drawingBufferHeight);
      entries.push({
        binding: 18,
        resource: uniforms.model_clippingPlanes().view,
      });
    }
    if (
      hasClippingPolygons ||
      drapedVectors !== undefined ||
      hasVerticalExaggeration
    ) {
      Matrix4.pack(
        Matrix4.fromRotationTranslation(
          state.eyeToEnu,
          Cartesian3.ZERO,
          normalScratch,
        ),
        values,
        uniformOffsets.geodetic,
      );
      Cartesian3.pack(
        state.eyeCartographic,
        values,
        uniformOffsets.geodetic + 16,
      );
      Cartesian2.pack(
        state.eyeEllipsoidCurvature,
        values,
        uniformOffsets.geodetic + 24,
      );
    }
    if (hasVerticalExaggeration) {
      const exaggeration = uniforms.u_verticalExaggerationAndRelativeHeight();
      values[uniformOffsets.verticalExaggeration] =
        frameState.mode === SceneMode.SCENE3D ? exaggeration.x : 1.0;
      values[uniformOffsets.verticalExaggeration + 1] = exaggeration.y;
    }
    if (hasClippingPolygons) {
      values[uniformOffsets.geodetic + 19] = command.owner.clippingPolygons
        .inverse
        ? 1.0
        : 0.0;
      Cartesian2.pack(
        uniforms.u_clippingCameraUv(),
        values,
        uniformOffsets.geodetic + 20,
      );
      Cartesian2.pack(
        uniforms.u_clippingRectangleInverseSize(),
        values,
        uniformOffsets.geodetic + 22,
      );
      entries.push(
        { binding: 23, resource: uniforms.u_clippingEdgeTexture().view },
        {
          binding: 24,
          resource: uniforms.u_clippingEdgePrimitiveIndicesTexture().view,
        },
        {
          binding: 25,
          resource: uniforms.u_clippingGridCellIndicesTexture().view,
        },
      );
    }
    if (modelFeature !== undefined) {
      unsignedValues[uniformOffsets.feature] = uniforms.model_featuresLength();
      unsignedValues[uniformOffsets.feature + 1] =
        uniforms.model_nullFeatureId?.() ?? 0xffffffff;
      unsignedValues[uniformOffsets.feature + 2] =
        command.pass === Pass.TRANSLUCENT ? 1 : 0;
      unsignedValues[uniformOffsets.feature + 3] =
        uniforms.model_commandTranslucent?.() ? 1 : 0;
      const style = uniforms.model_batchTexture() ?? context.defaultTexture;
      entries.push({ binding: 26, resource: style.view });
      if (entryPoint === "pick" || entryPoint === "snap") {
        const pick = uniforms.model_pickTexture?.() ?? context.defaultTexture;
        entries.push({ binding: 27, resource: pick.view });
      }
      if (modelFeature.uniform !== undefined) {
        const uniform = modelFeature.uniform;
        Matrix4.pack(
          Matrix4.fromRotationTranslation(
            uniforms[`${uniform}Transform`]?.() ?? Matrix3.IDENTITY,
            Cartesian3.ZERO,
            uvTransformScratch,
          ),
          values,
          uniformOffsets.featureTransform,
        );
        const ids = uniforms[uniform]();
        entries.push(
          { binding: 28, resource: ids.view },
          { binding: 29, resource: ids.gpuSampler },
        );
      }
    }
    if (entryPoint === "pickMetadata") {
      const reader = command.pickedMetadataInfo.metadataProperty.textureReader;
      Matrix4.pack(
        Matrix4.fromRotationTranslation(
          reader.transform ?? Matrix3.IDENTITY,
          Cartesian3.ZERO,
          uvTransformScratch,
        ),
        values,
        uniformOffsets.metadata,
      );
      const texture = reader.texture ?? context.defaultTexture;
      entries.push(
        { binding: 30, resource: texture.view },
        { binding: 31, resource: texture.gpuSampler },
      );
    }
    if (drapedVectors !== undefined) {
      Cartesian2.pack(
        uniforms.u_vectorCameraUv(),
        values,
        uniformOffsets.vectors + 8,
      );
      Cartesian2.pack(
        uniforms.u_vectorRectangleInverseSize(),
        values,
        uniformOffsets.vectors + 10,
      );
      const pick = entryPoint === "pick" || entryPoint === "snap";
      if (!coverageOnly || pick) {
        if (drapedVectors.hasPolylines) {
          const viewport = state.viewport;
          const projection = state.projection;
          Cartesian2.pack(
            uniforms.u_vectorMetersPerUv(),
            values,
            uniformOffsets.vectors,
          );
          values[uniformOffsets.vectors + 4] =
            2.0 *
            state.pixelRatio *
            Math.max(
              1.0 / (Math.abs(projection[0]) * viewport.width),
              1.0 / (Math.abs(projection[5]) * viewport.height),
            );
          values[uniformOffsets.vectors + 5] =
            projection[15] === 0.0 ? 1.0 : 0.0;
        }
        for (const entry of drapedVectors.entries) {
          if (!entry.pickOnly || pick) {
            entries.push({
              binding: entry.binding,
              resource: uniforms[entry.uniform]().view,
            });
          }
        }
      }
    }
    values[116] = state.splitPosition;
    const silhouettePass = uniforms.model_silhouettePass?.() ?? false;
    values[120] = silhouettePass
      ? (uniforms.model_silhouetteSize() * state.pixelRatio) /
        state.viewport.width
      : 0.0;
    values[121] = Number(silhouettePass);
    if (silhouettePass) {
      Color.pack(uniforms.model_silhouetteColor(), values, 124);
    }
    for (let i = 0; i < imagery.length; i++) {
      const { input, binding } = imagery[i];
      const { texture, imageryLayer: layer } = input;
      const offset = imageryOffset + i * imageryUniformFloats;
      Cartesian4.pack(input.textureTranslationAndScale, values, offset);
      Cartesian4.pack(input.textureCoordinateRectangle, values, offset + 4);
      values.set(
        [layer.alpha, layer.brightness, layer.contrast, layer.saturation],
        offset + 8,
      );
      values.set(
        [0, layer.hue, 1 / layer.gamma, layer.splitDirection],
        offset + 12,
      );
      if (layer.colorToAlpha !== undefined) {
        Color.pack(layer.colorToAlpha, values, offset + 20);
      }
      values[offset + 23] =
        layer.colorToAlpha === undefined ? -1 : layer.colorToAlphaThreshold;
      entries.push(
        { binding, resource: texture.view },
        { binding: binding + 1, resource: texture.gpuSampler },
      );
    }
    if (!coverageOnly || custom?.hasFragment) {
      materialExtras.bind?.(context, uniforms, entries);
    }
    custom?.bind(context, entries, nearestSamplers);
    entries.push({
      binding: 0,
      resource: context.allocateUniformBuffer(values),
    });
    return entries;
  };
}

function getModelBindingTypes(source) {
  const types = new Map();
  const declarations = source.matchAll(
    /@group\(0\)\s*@binding\((\d+)\)\s*var(?:<([^>]+)>)?\s+\w+\s*:\s*([^;]+);/g,
  );
  for (const [, binding, address, type] of declarations) {
    const visibility = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    const index = Number(binding);
    if (address === "uniform") {
      types.set(index, { visibility, buffer: { type: "uniform" } });
    } else if (address?.startsWith("storage")) {
      types.set(index, { visibility, buffer: { type: "read-only-storage" } });
    } else if (type === "sampler") {
      types.set(index, { visibility, sampler: { type: "filtering" } });
    } else {
      const texture = /^texture_(\w+)<([fiu]32)>$/.exec(type);
      if (texture !== null) {
        const [, dimension, component] = texture;
        types.set(index, {
          visibility,
          texture: {
            viewDimension: dimension.replaceAll("_", "-"),
            sampleType:
              component === "f32"
                ? "float"
                : component === "u32"
                  ? "uint"
                  : "sint",
          },
        });
      }
    }
  }
  return types;
}

function createModelBindingLayout(entries, types, nearestSamplers) {
  return entries.map(({ binding, resource }) => {
    const type = types.get(binding);
    if (type === undefined) {
      throw new Error(`Unknown model shader binding ${binding}.`);
    }
    const entry = { binding, ...type };
    if (nearestSamplers.has(binding)) {
      entry.sampler = { type: "non-filtering" };
    } else if (entry.texture !== undefined) {
      const sampleType = Texture.getSampleType(resource);
      if (sampleType !== undefined) {
        entry.texture = { ...entry.texture, sampleType };
      }
    }
    return entry;
  });
}

/** @private */
function createModelShaderProgram(resources, frameState) {
  const options = shaderForModel(resources, frameState.context.device.limits);
  const source = `${options.source}\n${weightedTranslucency}`;
  const bind = createBindings(options, frameState);
  const bindGroups = new BindGroupCache();
  const needsExplicitFloatLayouts =
    !frameState.context.textureFloatLinear &&
    options.custom?.hasSampledTextures === true;
  let bindingTypes;
  return new ShaderProgram({
    context: frameState.context,
    shareModules: options.custom === undefined,
    vertexShaderSource: source,
    fragmentShaderSource: source,
    vertexShaderEntryPoint: "vertex",
    fragmentShaderEntryPoint: "fragment",
    supportsShadows: true,
    pointShadowCasterSource: `
      @fragment fn castPointShadow(input: VertexOutput) -> @location(0) vec4f {
        rejectTransparentPick(input);
        return encodePointShadow(input.positionEC);
      }`,
    shadowReceiverSource: `
      fn shadowColorOutput(input: VertexOutput, facing: bool) -> FragmentOutput {
        let output = fragmentColorOutput(input, facing);
        let visibility = shadowMultiplier(input.positionEC, normalize(input.normalEC));
        return FragmentOutput(vec4f(output.color.rgb * visibility, output.color.a), output.depth);
      }
      @fragment fn receiveShadow(input: VertexOutput, @builtin(front_facing) facing: bool) -> FragmentOutput {
        return shadowColorOutput(input, facing);
      }
      @fragment fn receiveShadowOit(input: VertexOutput, @builtin(front_facing) facing: bool) -> TranslucencyOutput {
        let output = shadowColorOutput(input, facing);
        return encodeTranslucency(output.color, output.depth, input.position.z);
      }`,
    vertexAttributeLocations: options.usedLocations,
    pointCloudQuads: options.pointCloudQuads,
    pickFragmentEntryPoint: "pick",
    oitFragmentEntryPoint: "oit",
    snapFragmentEntryPoint: "snap",
    createMetadataPickProgram(program, info) {
      return createMetadataPickProgram(
        program,
        info,
        options.metadataCoordinates,
      );
    },
    getBindGroups(pipeline, command, context) {
      return [
        bindGroups.get(
          context.device,
          pipeline,
          command.uniformMap,
          bind(command, context),
        ),
      ];
    },
    prepareBindings: needsExplicitFloatLayouts
      ? (program, command, context) => {
          const nearestSamplers = new Set();
          const entries = bind(command, context, nearestSamplers);
          if (nearestSamplers.size === 0) {
            return { program, entries };
          }
          bindingTypes ??= getModelBindingTypes(source);
          const layout = createModelBindingLayout(
            entries,
            bindingTypes,
            nearestSamplers,
          );
          return {
            program: program.getProgramForBindingLayout(context, layout),
            entries,
          };
        }
      : undefined,
  });
}

export default createModelShaderProgram;
