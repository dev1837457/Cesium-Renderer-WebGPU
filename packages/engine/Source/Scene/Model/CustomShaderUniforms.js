import { DeveloperError } from "@cesium/core";
import Buffer from "../../Renderer/Buffer.js";
import Texture from "../../Renderer/Texture.js";

const scalarTypes = {
  float: "f32",
  int: "i32",
  bool: "u32",
};
const componentNames = ["x", "y", "z", "w"];
const colorNames = ["red", "green", "blue", "alpha"];

function getUniformLayout(type) {
  if (Object.hasOwn(scalarTypes, type)) {
    return { type: scalarTypes[type], columns: 1, rows: 1 };
  }
  const vector = /^(i|b)?vec([234])$/.exec(type);
  if (vector !== null) {
    const [, prefix, count] = vector;
    const scalar = prefix === "i" ? "i32" : prefix === "b" ? "u32" : "f32";
    return { type: `vec${count}<${scalar}>`, columns: 1, rows: Number(count) };
  }
  const matrix = /^mat([234])$/.exec(type);
  if (matrix !== null) {
    const size = Number(matrix[1]);
    return { type: `mat${size}x${size}f`, columns: size, rows: size };
  }
  throw new DeveloperError(`Unsupported WGSL custom uniform type: ${type}.`);
}

function packUniformValue(value, layout, packed, signed, unsigned) {
  const { type, offset, columns, rows, columnStride } = layout;
  const destination = type.startsWith("i")
    ? signed
    : type.startsWith("b")
      ? unsigned
      : packed;
  if (columns === 1 && rows === 1) {
    destination[offset] = Number(value);
    return;
  }
  for (let column = 0; column < columns; column++) {
    for (let row = 0; row < rows; row++) {
      const component = column * rows + row;
      destination[offset + column * columnStride + row] = Number(
        value[component] ??
          value[componentNames[row]] ??
          value[colorNames[row]],
      );
    }
  }
}

/**
 * Declares the textures and uniform fields used by a WGSL custom shader.
 * @private
 */
function createCustomShaderUniforms(
  customShader,
  shaderText,
  firstBinding,
  uniformName = "customUniforms",
) {
  const declarations = [];
  const fields = [];
  const textures = [];
  const values = [];
  const uniformBinding = firstBinding++;
  let floatCount = 0;
  for (const [name, uniform] of Object.entries(customShader.uniforms)) {
    if (!new RegExp(`\\b${name}\\b`).test(shaderText)) {
      continue;
    }
    const { type } = uniform;
    if (type === "sampler2D" || type === "samplerCube") {
      const dimension = type === "samplerCube" ? "cube" : "2d";
      const texture = firstBinding++;
      declarations.push(
        `@group(0) @binding(${texture}) var ${name}: texture_${dimension}<f32>;`,
      );
      let sampler;
      if (new RegExp(`\\b${name}Sampler\\b`).test(shaderText)) {
        sampler = firstBinding++;
        declarations.push(
          `@group(0) @binding(${sampler}) var ${name}Sampler: sampler;`,
        );
      }
      textures.push({ name, texture, sampler });
      continue;
    }
    const layout = getUniformLayout(type);
    const { columns, rows } = layout;
    const columnStride = rows < 3 ? rows : 4;
    fields.push(`@align(16) ${name}: ${layout.type},`);
    values.push({
      name,
      type,
      offset: floatCount,
      columns,
      rows,
      columnStride,
    });
    floatCount += Math.ceil((columns * columnStride) / 4) * 4;
  }
  if (fields.length !== 0) {
    declarations.push(`struct CustomUniforms { ${fields.join("\n")} }
      @group(0) @binding(${uniformBinding}) var<uniform> ${uniformName}: CustomUniforms;`);
  }

  const packed = new Float32Array(floatCount);
  const signed = new Int32Array(packed.buffer);
  const unsigned = new Uint32Array(packed.buffer);
  return {
    source: declarations.join("\n"),
    hasSampledTextures: textures.some(({ sampler }) => sampler !== undefined),
    bind(context, entries, nearestSamplers) {
      for (const { name, texture, sampler } of textures) {
        const value = customShader.uniformMap[name]();
        entries.push({ binding: texture, resource: value.view });
        if (sampler !== undefined) {
          entries.push({ binding: sampler, resource: value.gpuSampler });
          if (
            nearestSamplers !== undefined &&
            Texture.getSampleType(value.view) !== undefined
          ) {
            nearestSamplers.add(sampler);
          }
        }
      }
      if (floatCount === 0) {
        return;
      }
      for (const layout of values) {
        packUniformValue(
          customShader.uniformMap[layout.name](),
          layout,
          packed,
          signed,
          unsigned,
        );
      }
      const buffer = Buffer.createUniformBuffer({
        context,
        typedArray: packed,
      });
      context.destroyAfterFrame(buffer);
      entries.push({
        binding: uniformBinding,
        resource: { buffer: buffer._getBuffer() },
      });
    },
  };
}

export { getUniformLayout, packUniformValue };
export default createCustomShaderUniforms;
