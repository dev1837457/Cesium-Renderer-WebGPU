import { Cartesian3, DeveloperError } from "@cesium/core";
import fabricMaterial from "../Shaders/WebGPU/FabricMaterial.js";
import {
  getUniformLayout,
  packUniformValue,
} from "./Model/CustomShaderUniforms.js";
import Material from "./Material.js";

const imageSample =
  "textureSample(image, imageSampler, fabricTextureUv(materialInput.st * repeat))";
const bumpCoordinates = "materialInput.st * repeat";
const bumpTexelSize = "(1.0 / vec2f(textureDimensions(image)))";
const bumpHeight = `${imageSample}.channel`;
const bumpRight = `textureSample(image, imageSampler, fabricTextureUv(${bumpCoordinates} + vec2f(${bumpTexelSize}.x, 0.0))).channel`;
const bumpAbove = `textureSample(image, imageSampler, fabricTextureUv(${bumpCoordinates} + vec2f(0.0, ${bumpTexelSize}.y))).channel`;
function terrainRampSource(coordinate) {
  return {
    uniforms: ["image"],
    source: `
    fn getMaterial(input: FabricMaterialInput, image: texture_2d<f32>, imageSampler: sampler) -> FabricMaterialComponents {
      var result = defaultFabricMaterial(input);
      let color = textureSample(image, imageSampler, vec2f(${coordinate}, 0.5));
      result.diffuse = color.rgb;
      result.alpha = color.a;
      return result;
    }`,
  };
}

const terrainSources = {
  [Material.SlopeRampMaterialType]: terrainRampSource(
    "terrainSlope(input.world, input.terrainNormalEC) / 1.570796327",
  ),
  [Material.AspectRampMaterialType]: terrainRampSource(
    "terrainAspect(input.world, input.terrainNormalEC)",
  ),
  [Material.WaterMaskType]: {
    uniforms: ["waterColor", "landColor"],
    source: `
    fn getMaterial(input: FabricMaterialInput, waterColor: vec4f, landColor: vec4f) -> FabricMaterialComponents {
      var result = defaultFabricMaterial(input);
      let color = mix(landColor, waterColor, surfaceWaterMask(input.st));
      result.diffuse = color.rgb;
      result.alpha = color.a;
      return result;
    }`,
  },
  [Material.ElevationContourType]: {
    uniforms: ["color", "spacing", "width"],
    source: `
    fn getMaterial(input: FabricMaterialInput, color: vec4f, spacing: f32, width: f32) -> FabricMaterialComponents {
      var result = defaultFabricMaterial(input);
      let interval = max(spacing, 0.000001);
      let delta = max(abs(dpdx(input.height)), abs(dpdy(input.height)));
      let coverage = fract(input.height / interval) * interval < delta * width * input.pixelRatio;
      result.diffuse = color.rgb;
      result.alpha = color.a * select(0.0, 1.0, coverage);
      return result;
    }`,
  },
  [Material.ElevationRampType]: {
    uniforms: ["image", "minimumHeight", "maximumHeight"],
    source: `
    fn getMaterial(input: FabricMaterialInput, image: texture_2d<f32>, imageSampler: sampler, minimumHeight: f32, maximumHeight: f32) -> FabricMaterialComponents {
      var result = defaultFabricMaterial(input);
      let fraction = clamp((input.height - minimumHeight) / max(maximumHeight - minimumHeight, 0.000001), 0.0, 1.0);
      let color = textureSample(image, imageSampler, vec2f(fraction, 0.5));
      result.diffuse = color.rgb;
      result.alpha = color.a;
      return result;
    }`,
  },
};
const builtInComponents = {
  [Material.ColorType]: {
    diffuse: "color.rgb",
    alpha: "color.a",
  },
  [Material.ImageType]: {
    diffuse: `${imageSample}.rgb * color.rgb`,
    alpha: `${imageSample}.a * color.a`,
  },
  [Material.DiffuseMapType]: { diffuse: `${imageSample}.channels` },
  [Material.EmissionMapType]: { emission: `${imageSample}.channels` },
  [Material.AlphaMapType]: { alpha: `${imageSample}.channel` },
  [Material.SpecularMapType]: { specular: `${imageSample}.channel` },
  [Material.BumpMapType]: {
    normal: `fabricMappedNormal(materialInput, vec2f(${bumpHeight} - ${bumpRight}, ${bumpHeight} - ${bumpAbove}), strength)`,
  },
  [Material.NormalMapType]: {
    normal: `fabricMappedNormal(materialInput, (${imageSample}.channels).xy * 2.0 - 1.0, strength)`,
  },
};

function usesName(source, name) {
  return new RegExp(`\\b${name}\\b`).test(source);
}

function addUniforms(node, names, state, declarations) {
  const fields = [];
  const layout = [];
  const argumentsList = [];
  const expressions = [];
  const textureBindings = [];
  let size = 0;
  for (const name of names) {
    const type = Material._getUniformType(
      node.material._template.uniforms[name],
    );
    if (type === "channels") {
      continue;
    }
    if (type === "sampler2D" || type === "samplerCube") {
      const dimension = type === "samplerCube" ? "cube" : "2d";
      const shaderType = `texture_${dimension}<f32>`;
      const shaderName = `fabricTexture${node.index}_${name}`;
      const binding = state.nextBinding;
      state.nextBinding += 2;
      declarations.push(
        `@group(0) @binding(${binding}) var ${shaderName}: ${shaderType};`,
        `@group(0) @binding(${binding + 1}) var ${shaderName}Sampler: sampler;`,
      );
      argumentsList.push(`${name}: ${shaderType}`, `${name}Sampler: sampler`);
      expressions.push(shaderName, `${shaderName}Sampler`);
      textureBindings.push({ name, binding, dimension });
      continue;
    }

    const field = getUniformLayout(type);
    const { columns, rows } = field;
    const columnStride = rows < 3 ? rows : 4;
    const fieldsName = `fabricFields${node.index}`;
    fields.push(`@align(16) ${name}: ${field.type},`);
    layout.push({ name, type, offset: size, columns, rows, columnStride });
    size += Math.ceil((columns * columnStride) / 4) * 4;
    const isBoolean = type === "bool";
    argumentsList.push(`${name}: ${isBoolean ? "bool" : field.type}`);
    expressions.push(`${fieldsName}.${name}${isBoolean ? " != 0u" : ""}`);
  }

  let bufferBinding;
  if (size > 0) {
    bufferBinding = state.nextBinding++;
    declarations.push(
      `struct FabricFields${node.index} { ${fields.join("\n")} }`,
      `@group(0) @binding(${bufferBinding}) var<uniform> fabricFields${node.index}: FabricFields${node.index};`,
    );
  }
  const packed = new Float32Array(size);
  const signed = new Int32Array(packed.buffer);
  const unsigned = new Uint32Array(packed.buffer);
  return {
    argumentsList,
    expressions,
    bind(context, material, entries) {
      for (const { name, binding, dimension } of textureBindings) {
        const texture =
          material._textures[name] ??
          (dimension === "cube"
            ? context.defaultCubeMap
            : context.defaultTexture);
        entries.push(
          { binding, resource: texture.view },
          { binding: binding + 1, resource: texture.gpuSampler },
        );
      }
      if (size === 0) {
        return;
      }
      for (const field of layout) {
        packUniformValue(
          material.uniforms[field.name],
          field,
          packed,
          signed,
          unsigned,
        );
      }
      const buffer = context.allocateUniformBuffer(packed);
      entries.push({
        binding: bufferBinding,
        resource: buffer,
      });
    },
  };
}

function compileNode(material, state, declarations, binders, path = []) {
  const index = state.nextIndex++;
  const functionName = `renderFabricNode${index}`;
  const customSource = material.fabric.source;
  const customComponents = material.fabric.components;
  const template = material._template;
  const builtIn = builtInComponents[material.type];
  const components =
    customComponents ??
    (customSource === undefined ? (builtIn ?? template.components) : undefined);
  const terrain =
    state.globe && customSource === undefined && components === undefined
      ? terrainSources[material.type]
      : undefined;
  let source =
    customSource ??
    (components === undefined
      ? (terrain?.source ?? template.source)
      : undefined);
  const content = source ?? Object.values(components ?? {}).join("\n");
  const names =
    terrain?.uniforms ??
    Object.keys(template.uniforms).filter((name) => usesName(content, name));
  const uniform = addUniforms({ index, material }, names, state, declarations);
  binders.push({ path, bind: uniform.bind });
  for (const [name, child] of Object.entries(material.materials)) {
    if (usesName(content, name)) {
      const childFunction = compileNode(child, state, declarations, binders, [
        ...path,
        name,
      ]);
      uniform.argumentsList.push(`${name}: FabricMaterialComponents`);
      uniform.expressions.push(`${childFunction}(materialInput)`);
    }
  }

  const body = `evaluateFabricNode${index}`;
  if (source === undefined) {
    const assignments = Object.entries(components ?? {}).map(
      ([name, expression]) => {
        for (const key of names) {
          const uniform = template.uniforms[key];
          if (Material._getUniformType(uniform) === "channels") {
            expression = expression.replace(
              new RegExp(`\\.${key}\\b`, "g"),
              `.${uniform}`,
            );
          }
        }
        return `result.${name} = ${expression};`;
      },
    );
    source = `
      fn ${body}(${["materialInput: FabricMaterialInput", ...uniform.argumentsList].join(", ")}) -> FabricMaterialComponents {
        var result = defaultFabricMaterial(materialInput);
        ${assignments.join("\n")}
        return result;
      }`;
  } else {
    if (!/\bfn\s+getMaterial\b/.test(source)) {
      throw new DeveloperError(
        "A Fabric source must define a WGSL getMaterial function.",
      );
    }
    source = source.replace(/\bgetMaterial\b/g, body);
  }
  declarations.push(
    source,
    `
    fn ${functionName}(materialInput: FabricMaterialInput) -> FabricMaterialComponents {
      return ${body}(${["materialInput", ...uniform.expressions].join(", ")});
    }`,
  );
  return functionName;
}

function createFabricMaterial(material, firstBinding, globe = false) {
  const state = { nextIndex: 0, nextBinding: firstBinding, globe };
  const { components, source } = material.fabric;
  const lit =
    components?.normal !== undefined ||
    components?.specular !== undefined ||
    /\.(?:normal|specular)\s*=/.test(source ?? "");
  const lightingBinding = lit ? state.nextBinding++ : undefined;
  const declarations = [
    fabricMaterial.replace(
      "FABRIC_COLOR",
      lit
        ? "return lightFabricMaterial(material, positionEC);"
        : "return vec4f(material.diffuse + material.emission, material.alpha);",
    ),
  ];
  if (globe) {
    declarations.push(`
      fn renderGlobeFabricMaterial(input: SurfaceVertex) -> vec4f {
        return renderFabricMaterialAtHeight(input.uv.xy, input.positionEC, input.height, uniforms.pixelRatio, input.world, input.normalEC);
      }
    `);
  }
  if (lit) {
    declarations.push(`
      struct FabricLight { direction: vec4f, color: vec4f }
      @group(0) @binding(${lightingBinding}) var<uniform> fabricLight: FabricLight;
      fn lightFabricMaterial(material: FabricMaterialComponents, positionEC: vec3f) -> vec4f {
        if fabricLight.direction.w != 0.0 {
          return vec4f(material.diffuse + material.emission, material.alpha);
        }
        let normal = normalize(material.normal);
        let diffuse = max(normal.z, 0.0) + max(normal.y, 0.0);
        let reflection = reflect(-fabricLight.direction.xyz, normal);
        let specular = material.specular * pow(max(0.0, dot(reflection, normalize(-positionEC))), material.shininess);
        let color = 0.5 * material.diffuse * (vec3f(1.0) + diffuse * fabricLight.color.xyz) +
                    material.emission + specular * fabricLight.color.xyz;
        return vec4f(color, material.alpha);
      }
    `);
  }
  const binders = [];
  compileNode(material, state, declarations, binders);
  const light = new Float32Array(8);
  return {
    shader: declarations.join("\n"),
    functionName: globe ? "renderGlobeFabricMaterial" : "renderFabricMaterial",
    nextBinding: state.nextBinding,
    lighting: true,
    bind(context, material, entries, flat = false) {
      if (lit) {
        const state = context.uniformState;
        Cartesian3.pack(state.lightDirectionEC, light, 0);
        light[3] = Number(flat);
        Cartesian3.pack(state.lightColor, light, 4);
        const buffer = context.allocateUniformBuffer(light);
        entries.push({
          binding: lightingBinding,
          resource: buffer,
        });
      }
      for (const { path, bind } of binders) {
        const node = path.reduce(
          (parent, name) => parent.materials[name],
          material,
        );
        bind(context, node, entries);
      }
    },
  };
}

export function getFabricMaterialTextureCount(material) {
  let count = 0;
  for (const value of Object.values(material._template.uniforms)) {
    const type = Material._getUniformType(value);
    count += Number(type === "sampler2D" || type === "samplerCube");
  }
  for (const child of Object.values(material.materials)) {
    count += getFabricMaterialTextureCount(child);
  }
  return count;
}

export default createFabricMaterial;
