import { declareSampler, declareTexture } from "./ModelShaderBindings.js";
import { DeveloperError } from "@cesium/core";
import createCustomShaderUniforms from "./CustomShaderUniforms.js";
import CustomShaderMode from "./CustomShaderMode.js";
import createMetadataConstants, {
  decodeMetadataAttribute,
  decodeMetadataTexture,
} from "./ModelCustomShaderMetadata.js";
import MetadataPipelineStage from "./MetadataPipelineStage.js";
import ModelUtility from "./ModelUtility.js";
import ModelComponents from "../ModelComponents.js";

const vectorTypes = {
  float: "f32",
  vec2: "vec2f",
  vec3: "vec3f",
  vec4: "vec4f",
  int: "i32",
  ivec2: "vec2i",
  ivec3: "vec3i",
  ivec4: "vec4i",
};
const matrixSizes = { mat2: 2, mat3: 3, mat4: 4 };

function declareAttributes(
  names,
  resources,
  declare,
  outputs,
  values,
  pointCloudQuads,
  toEye,
) {
  const primitive = resources.runtimePrimitive.primitive;
  const primitiveAttributes = new Map(
    primitive.attributes.map((attribute) => {
      const info = ModelUtility.getAttributeInfo(attribute);
      return [info.variableName, info];
    }),
  );
  const vertex = new Map([
    ["positionMC", { type: "vec3f", value: "positionMC" }],
    ["normalMC", { type: "vec3f", value: "normalMC" }],
  ]);
  const fragment = new Map([
    ["positionEC", { type: "vec3f", value: "input.positionEC" }],
    ["normalEC", { type: "vec3f", value: "geometryNormal" }],
    ["color_0", { type: "vec4f", value: "input.color" }],
  ]);
  for (const name of names) {
    if (name === "tangentMC" || name === "bitangentMC") {
      vertex.set(name, { type: "vec3f", value: name });
      continue;
    }
    if (name === "tangentEC" || name === "bitangentEC") {
      outputs.push(`${name}: vec3f,`);
      values.push(`${toEye(name.replace("EC", "MC"))},`);
      fragment.set(name, { type: "vec3f", value: `normalize(input.${name})` });
      continue;
    }
    if (name === "positionWC") {
      fragment.set(name, {
        type: "vec3f",
        value: "(uniforms.inverseView * vec4f(input.positionEC, 1.0)).xyz",
      });
      continue;
    }
    if (name === "pointCoord") {
      let value = "vec2f(0.5)";
      if (pointCloudQuads) {
        outputs.push(`@interpolate(linear) pointCoord: vec2f,`);
        values.push("corners[corner] * vec2f(0.5, -0.5) + vec2f(0.5),");
        value = "input.pointCoord";
      }
      fragment.set(name, { type: "vec2f", value });
      continue;
    }
    if (name === "positionEC" || name === "normalEC") {
      continue;
    }
    let result = vertex.get(name);
    if (result === undefined) {
      const info = primitiveAttributes.get(name);
      const type =
        vectorTypes[info?.glslType] ??
        (name.startsWith("texCoord_") ? "vec2f" : "vec4f");
      const attribute = declare(`a_${name}`, `customAttribute_${name}`);
      let value = `${type}()`;
      if (attribute !== undefined) {
        const field = `input.${attribute.field}`;
        value =
          type === "vec4f" && attribute.components === 3
            ? `vec4f(${field}, 1.0)`
            : `${type}(${field})`;
      }
      result = { type, value };
      vertex.set(name, result);
    }
    if (
      Object.hasOwn(
        resources.model.customShader.usedVariablesFragment.attributeSet,
        name,
      ) &&
      !fragment.has(name)
    ) {
      const field = `customVarying_${name}`;
      const interpolation = /i32|vec[234]i/.test(result.type)
        ? "@interpolate(flat) "
        : "";
      outputs.push(`${interpolation}${field}: ${result.type},`);
      values.push(`${result.value},`);
      fragment.set(name, { type: result.type, value: `input.${field}` });
    }
  }
  return { vertex, fragment };
}

function makeInput(stage, fields, extensions = []) {
  const attributeFields = Array.from(
    fields,
    ([name, { type }]) => `${name}: ${type},`,
  );
  const inputFields = extensions.map(({ name, type }) => `${name}: ${type},`);
  return {
    source: `
      struct ${stage}Attributes { ${attributeFields.join("\n")} }
      struct ${stage}Input {
        attributes: ${stage}Attributes,
        ${inputFields.join("\n")}
      }
    `,
    expression: `${stage}Input(${[
      `${stage}Attributes(${Array.from(fields.values(), ({ value }) => value).join(", ")})`,
      ...extensions.map(({ value }) => value),
    ].join(", ")})`,
  };
}

function textureCoordinates(uv, transform) {
  if (transform === undefined) {
    return uv;
  }
  const values = Array.from({ length: 9 }, (_, index) =>
    Number(transform[index]).toExponential(9),
  );
  return `(mat3x3f(${values.join(", ")}) * vec3f(${uv}, 1.0)).xy`;
}

function addTextureSample(reader, uv, textures, declarations, firstBinding) {
  const index = textures.length;
  const binding = firstBinding + 2 * index;
  const texture = `customTexture${index}`;
  const sampler = `customSampler${index}`;
  textures.push({
    reader,
    binding,
    bindings: [
      declareTexture(binding, texture),
      declareSampler(binding + 1, sampler),
    ],
  });
  const coordinates = textureCoordinates(uv, reader.transform);
  const functionName = `sampleCustomTexture${index}`;
  declarations.push(`
    fn ${functionName}(input: VertexOutput) -> vec4f {
      let uv = ${coordinates};
      return textureSampleLevel(${texture}, ${sampler}, vec2f(uv.x, 1.0 - uv.y), 0.0);
    }
  `);
  return `${functionName}(input)`;
}

function metadataFields(resources, stage, features, shader) {
  const {
    declare,
    varyings,
    values,
    metadataCoordinates,
    textures,
    declarations,
    firstBinding,
    tableBindings,
  } = shader;
  const { model, runtimePrimitive } = resources;
  const primitive = runtimePrimitive.primitive;
  const vertexStage = stage === "Vertex";
  const requested = vertexStage
    ? model.customShader.usedVariablesVertex
    : model.customShader.usedVariablesFragment;
  const structuralMetadata = model.structuralMetadata;
  const tilesetStatistics =
    model.content?.tileset.metadataExtension?.statistics;
  const fields = new Map();
  const classFields = new Map();
  const statisticsFields = new Map();

  function addField(name, classProperty, decoded, statistics) {
    fields.set(name, decoded);
    if (Object.hasOwn(requested.metadataClassSet, name)) {
      classFields.set(
        name,
        createMetadataConstants(
          classProperty,
          MetadataPipelineStage.METADATA_CLASS_FIELDS,
          decoded,
          `Custom${stage}Class_${name}`,
          declarations,
        ),
      );
    }
    if (
      statistics !== undefined &&
      Object.hasOwn(requested.metadataStatisticsSet, name)
    ) {
      statisticsFields.set(
        name,
        createMetadataConstants(
          statistics,
          MetadataPipelineStage.METADATA_STATISTICS_FIELDS,
          decoded,
          `Custom${stage}Statistics_${name}`,
          declarations,
        ),
      );
    }
  }

  for (const id of primitive.propertyAttributeIds ?? []) {
    const propertyAttribute = structuralMetadata?.propertyAttributes?.[id];
    const statistics = tilesetStatistics?.classes[propertyAttribute?.class.id];
    for (const [id, property] of Object.entries(
      propertyAttribute?.properties ?? {},
    )) {
      const name = ModelUtility.sanitizeGlslIdentifier(id);
      if (!Object.hasOwn(requested.metadataSet, name) || fields.has(name)) {
        continue;
      }
      const gltfAttribute = ModelUtility.getAttributeByName(
        primitive,
        property.attribute,
      );
      if (gltfAttribute === undefined) {
        continue;
      }
      const { variableName } = ModelUtility.getAttributeInfo(gltfAttribute);
      const attribute = declare(
        `a_${variableName}`,
        `metadataAttribute_${name}`,
      );
      if (attribute === undefined) {
        continue;
      }
      let input = `input.${attribute.field}`;
      if (!vertexStage) {
        const output = `metadataVarying_${name}`;
        const flat = /[iu]32/.test(attribute.type) ? "@interpolate(flat) " : "";
        varyings.push(`${flat}${output}: ${attribute.type},`);
        values.push(`${input},`);
        input = `input.${output}`;
      }
      addField(
        name,
        property.classProperty,
        decodeMetadataAttribute(property, input, attribute),
        statistics?.properties[id],
      );
    }
  }

  for (const id of vertexStage ? [] : (primitive.propertyTextureIds ?? [])) {
    const texture = structuralMetadata?.propertyTextures?.[id];
    const statistics = tilesetStatistics?.classes[texture?.class.id];
    for (const [id, property] of Object.entries(texture?.properties ?? {})) {
      const reader = property.textureReader;
      const coordinate = metadataCoordinates.get(reader);
      const name = ModelUtility.sanitizeGlslIdentifier(id);
      if (
        coordinate === undefined ||
        !Object.hasOwn(requested.metadataSet, name) ||
        fields.has(name) ||
        !property.classProperty.isGpuCompatible(reader.channels.length)
      ) {
        continue;
      }
      const sample = addTextureSample(
        reader,
        `input.${coordinate}`,
        textures,
        declarations,
        firstBinding,
      );
      addField(
        name,
        property.classProperty,
        decodeMetadataTexture(
          property.classProperty,
          property,
          reader.channels,
          sample,
          declarations,
          `${stage}_${name}`,
        ),
        statistics?.properties[id],
      );
    }
  }

  const tables = new Map();
  for (const feature of features.available) {
    const table = structuralMetadata?.propertyTables?.[feature.propertyTableId];
    if (table?.texture !== undefined) {
      tables.set(table, feature);
    }
  }
  for (const [table, feature] of tables) {
    const statistics = tilesetStatistics?.classes[table.class.id];
    let propertyIndex = 0;
    for (const [id, classProperty] of Object.entries(table.class.properties)) {
      if (!classProperty.isGpuCompatible(4)) {
        continue;
      }
      const offset = propertyIndex++ * table.count;
      const name = ModelUtility.sanitizeGlslIdentifier(id);
      if (!Object.hasOwn(requested.metadataSet, name) || fields.has(name)) {
        continue;
      }
      const featureId = features.getValue(feature);
      if (featureId === undefined) {
        continue;
      }
      let sampleFunction = tableBindings.get(table);
      if (sampleFunction === undefined) {
        const index = textures.length;
        const binding = firstBinding + 2 * index;
        const texture = `customPropertyTable${index}`;
        sampleFunction = `readCustomPropertyTable${index}`;
        tableBindings.set(table, sampleFunction);
        textures.push({
          reader: table,
          binding,
          loadOnly: true,
          bindings: [declareTexture(binding, texture)],
        });
        declarations.push(`
          fn ${sampleFunction}(featureId: i32, offset: i32) -> vec4f {
            if (featureId < 0 || featureId >= ${table.count}) { return vec4f(); }
            let dimensions = vec2i(textureDimensions(${texture}));
            let index = offset + featureId;
            let pixel = vec2i(index % dimensions.x, dimensions.y - 1 - index / dimensions.x);
            return textureLoad(${texture}, pixel, 0);
          }
        `);
      }
      addField(
        name,
        classProperty,
        decodeMetadataTexture(
          classProperty,
          table.properties[id] ?? classProperty,
          "rgba",
          `${sampleFunction}(${featureId}, ${offset})`,
          declarations,
          `${stage}_${name}`,
        ),
        statistics?.properties[id],
      );
    }
  }
  return { fields, classFields, statisticsFields };
}

function createFeatureFields(resources, stage, shader) {
  const { declare, varyings, values, textures, declarations, firstBinding } =
    shader;
  const custom = resources.model.customShader;
  const primitive = resources.runtimePrimitive.primitive;
  const vertexStage = stage === "Vertex";
  const requested = vertexStage
    ? custom.usedVariablesVertex.featureIdSet
    : custom.usedVariablesFragment.featureIdSet;
  const instances = resources.runtimeNode?.node?.instances?.featureIds ?? [];
  const available = [...(primitive.featureIds ?? []), ...instances].filter(
    (feature) => !vertexStage || feature.textureReader === undefined,
  );
  const reads = new Map();
  const fields = new Map();
  function getValue(feature) {
    if (feature === undefined || reads.has(feature)) {
      return reads.get(feature);
    }
    const index = reads.size;
    let value;
    const reader = feature.textureReader;
    if (reader !== undefined) {
      const set = reader.texCoord ?? 0;
      const attribute = declare(`a_texCoord_${set}`, `uv${set}`);
      if (attribute !== undefined) {
        const field = `customFeatureUv${index}`;
        varyings.push(`${field}: vec2f,`);
        values.push(`input.${attribute.field},`);
        const sample = addTextureSample(
          reader,
          `input.${field}`,
          textures,
          declarations,
          firstBinding,
        );
        const unpack = Array.from(
          reader.channels,
          (channel, index) =>
            `(u32(round(texel.${channel} * 255.0)) << ${8 * index}u)`,
        );
        const functionName = `readCustomFeature${index}`;
        declarations.push(`fn ${functionName}(input: VertexOutput) -> i32 {
          let texel = ${sample};
          return i32(${unpack.join(" | ")});
        }`);
        value = `${functionName}(input)`;
      }
    } else {
      const prefix = instances.includes(feature)
        ? "a_instanceFeatureId_"
        : "a_featureId_";
      const attributeName =
        feature instanceof ModelComponents.FeatureIdImplicitRange
          ? `a_implicit_${feature.positionalLabel}`
          : `${prefix}${feature.setIndex}`;
      const attribute = declare(attributeName, `custom${stage}Feature${index}`);
      if (attribute !== undefined) {
        value = `i32(input.${attribute.field})`;
        if (!vertexStage) {
          const field = `customFeatureId${index}`;
          varyings.push(`@interpolate(flat) ${field}: i32,`);
          values.push(`${value},`);
          value = `input.${field}`;
        }
      }
    }
    reads.set(feature, value);
    return value;
  }

  for (const name of Object.keys(requested)) {
    const feature = available.find(
      ({ label, positionalLabel }) =>
        label === name || positionalLabel === name,
    );
    fields.set(name, { type: "i32", value: getValue(feature) ?? "0" });
  }
  return { fields, available, getValue };
}

function makeInputExtension(name, type, entries, declarations) {
  if (entries.size === 0) {
    return [];
  }
  const fields = Array.from(
    entries,
    ([field, { type }]) => `${field}: ${type},`,
  );
  const values = Array.from(entries.values(), ({ value }) => value);
  declarations.push(`struct ${type} { ${fields.join("\n")} }`);
  return [{ name, type, value: `${type}(${values.join(", ")})` }];
}

function metadataExtensions(stage, metadata, declarations) {
  return [
    ...makeInputExtension(
      "metadata",
      `Custom${stage}Metadata`,
      metadata.fields,
      declarations,
    ),
    ...makeInputExtension(
      "metadataClass",
      `Custom${stage}MetadataClass`,
      metadata.classFields,
      declarations,
    ),
    ...makeInputExtension(
      "metadataStatistics",
      `Custom${stage}MetadataStatistics`,
      metadata.statisticsFields,
      declarations,
    ),
  ];
}

function customInput(resources, stage, attributes, shader) {
  const inputShader = {
    ...shader,
    declarations: [],
    textures: shader.textures.slice(),
    varyings: [],
    values: [],
    tableBindings: new Map(shader.tableBindings),
  };
  const { declarations } = inputShader;
  const features = createFeatureFields(resources, stage, inputShader);
  const metadata = metadataFields(resources, stage, features, inputShader);
  const custom = resources.model.customShader;
  const requested =
    stage === "Vertex"
      ? custom.usedVariablesVertex
      : custom.usedVariablesFragment;
  const required = [
    [requested.metadataSet, metadata.fields],
    [requested.metadataClassSet, metadata.classFields],
    [requested.metadataStatisticsSet, metadata.statisticsFields],
  ];
  if (
    required.some(([names, entries]) =>
      Object.keys(names).some((name) => !entries.has(name)),
    )
  ) {
    // A custom shader may be shared by primitives with different metadata.
    return undefined;
  }
  const extensions = [
    ...metadataExtensions(stage, metadata, declarations),
    ...makeInputExtension(
      "featureIds",
      `Custom${stage}FeatureIds`,
      features.fields,
      declarations,
    ),
  ];
  shader.tableBindings = inputShader.tableBindings;
  shader.textures.push(...inputShader.textures.slice(shader.textures.length));
  shader.varyings.push(...inputShader.varyings);
  shader.values.push(...inputShader.values);
  shader.declarations.push(...declarations);
  return makeInput(stage, attributes, extensions);
}

/**
 * Inserts the custom WGSL callbacks into the model's existing draw program.
 * @private
 */
function createModelCustomShader(
  resources,
  declare,
  varyings,
  values,
  firstBinding,
  metadataCoordinates,
  pointCloudQuads,
  toEye,
) {
  const custom = resources.model.customShader;
  const vertex = custom?.vertexShaderText;
  const fragment = custom?.fragmentShaderText;
  if (vertex === undefined && fragment === undefined) {
    return undefined;
  }

  const names = new Set([
    ...Object.keys(custom.usedVariablesVertex.attributeSet),
    ...Object.keys(custom.usedVariablesFragment.attributeSet),
  ]);
  const attributes = declareAttributes(
    names,
    resources,
    declare,
    varyings,
    values,
    pointCloudQuads,
    toEye,
  );
  const declarations = [];
  const textures = [];
  const shader = {
    declare,
    varyings,
    values,
    metadataCoordinates,
    declarations,
    textures,
    firstBinding,
    tableBindings: new Map(),
  };
  let vertexCall = "";
  let fragmentCall = "";
  const vertexInput =
    vertex === undefined
      ? undefined
      : customInput(resources, "Vertex", attributes.vertex, shader);
  const fragmentInput =
    fragment === undefined
      ? undefined
      : customInput(resources, "Fragment", attributes.fragment, shader);
  if (vertexInput === undefined && fragmentInput === undefined) {
    return undefined;
  }
  if (vertexInput !== undefined) {
    declarations.push(
      vertexInput.source,
      `struct ModelVertexOutput {
      positionMC: vec3f,
      pointSize: f32,
    }`,
      vertex,
    );
    vertexCall = `
      var customOutput = ModelVertexOutput(positionMC, -1.0);
      vertexMain(${vertexInput.expression}, &customOutput);
      positionMC = customOutput.positionMC;
      customPointSize = customOutput.pointSize;
    `;
  }
  const restoreVaryings = [];
  for (const [name, varyingType] of Object.entries(custom.varyings)) {
    const matrixSize = matrixSizes[varyingType];
    const type =
      matrixSize === undefined
        ? vectorTypes[varyingType]
        : `mat${matrixSize}x${matrixSize}f`;
    if (type === undefined) {
      throw new DeveloperError(
        `Unsupported WGSL custom varying type: ${varyingType}.`,
      );
    }
    declarations.push(`var<private> ${name}: ${type};`);
    if (fragmentInput === undefined) {
      continue;
    }
    if (matrixSize === undefined) {
      const interpolation = /i32|vec[234]i/.test(type)
        ? "@interpolate(flat) "
        : "";
      varyings.push(`${interpolation}${name}: ${type},`);
      values.push(`${name},`);
      restoreVaryings.push(`${name} = input.${name};`);
    } else {
      const columns = [];
      for (let index = 0; index < matrixSize; ++index) {
        const field = `${name}_column${index}`;
        varyings.push(`${field}: vec${matrixSize}f,`);
        values.push(`${name}[${index}],`);
        columns.push(`input.${field}`);
      }
      restoreVaryings.push(`${name} = ${type}(${columns.join(", ")});`);
    }
  }
  if (fragmentInput !== undefined) {
    declarations.push(fragmentInput.source, fragment);
    const reset =
      custom.mode === CustomShaderMode.REPLACE_MATERIAL
        ? "material = makeModelMaterial(vec4f(0.0, 0.0, 0.0, 1.0), normal, vec3f(0.0), 0.0, 1.0, 1.0);"
        : "";
    fragmentCall = `
      ${reset}
      ${restoreVaryings.join("\n")}
      fragmentMain(${fragmentInput.expression}, &material);
    `;
  }
  const uniforms = createCustomShaderUniforms(
    custom,
    [vertexInput && vertex, fragmentInput && fragment].join("\n"),
    firstBinding + 2 * textures.length,
  );
  const textureBindings = textures.flatMap(({ bindings }) => bindings);
  declarations.unshift(
    uniforms.source,
    ...textureBindings.map(({ source }) => source),
  );
  return {
    bindings: [...uniforms.bindings, ...textureBindings],
    source: declarations.join("\n"),
    vertexCall,
    fragmentCall,
    hasFragment: fragmentInput !== undefined,
    usesWorldPosition: fragmentInput !== undefined && names.has("positionWC"),
    hasSampledTextures: uniforms.hasSampledTextures,
    bind(context, entries, nearestSamplers) {
      uniforms.bind(context, entries, nearestSamplers);
      for (const { reader, binding, loadOnly } of textures) {
        const texture = reader.texture ?? context.defaultTexture;
        entries.push({ binding, resource: texture.view });
        if (!loadOnly) {
          entries.push({ binding: binding + 1, resource: texture.gpuSampler });
        }
      }
    },
  };
}

export default createModelCustomShader;
