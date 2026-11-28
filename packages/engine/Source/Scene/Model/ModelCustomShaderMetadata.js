import MetadataComponentType from "../MetadataComponentType.js";
import MetadataType from "../MetadataType.js";

function metadataLiteral(value, type, count) {
  if (value === undefined) {
    return `${type}()`;
  }
  const literal = (component) => {
    if (type.includes("u32")) {
      return `${Math.max(0, Math.min(4294967295, Math.trunc(Number(component))))}u`;
    }
    if (type.includes("i32")) {
      return `${Math.max(-2147483648, Math.min(2147483647, Math.trunc(Number(component))))}i`;
    }
    return Number(component).toExponential(9);
  };
  if (count === 1) {
    return `${type}(${literal(value)})`;
  }
  const names = ["x", "y", "z", "w"];
  const components = Array.from({ length: count }, (_, index) =>
    literal(value[index] ?? value[names[index]]),
  );
  return `${type}(${components.join(", ")})`;
}

export function decodeMetadataTexture(
  classProperty,
  property,
  channels,
  sample,
  declarations,
  name,
) {
  const componentType = MetadataComponentType.gpuComponentType(
    classProperty.valueType,
  );
  const integer = MetadataComponentType.isIntegerType(componentType);
  const signed =
    integer && !MetadataComponentType.isUnsignedIntegerType(componentType);
  const normalized = classProperty.normalized;
  const transform = property.hasValueTransform;
  const count =
    MetadataType.getComponentCount(classProperty.type) *
    (classProperty.isArray ? classProperty.arrayLength : 1);
  const bytes = MetadataComponentType.getSizeInBytes(componentType);
  const scalar =
    !integer || normalized || transform ? "f32" : signed ? "i32" : "u32";
  const type = count === 1 ? scalar : `vec${count}<${scalar}>`;
  const components = [];
  for (let index = 0; index < count; ++index) {
    const componentChannels = channels.slice(
      index * bytes,
      (index + 1) * bytes,
    );
    const terms = Array.from(
      componentChannels,
      (channel, byte) =>
        `(u32(round(texel.${channel} * 255.0)) << ${byte * 8}u)`,
    );
    const bits = `(${terms.join(" | ")})`;
    let result = bits;
    if (!integer) {
      result = `bitcast<f32>(${bits})`;
    } else if (signed) {
      const shift = 32 - bytes * 8;
      result = `(bitcast<i32>(${bits} << ${shift}u) >> ${shift}u)`;
    }
    if (normalized) {
      const maximum = Number(
        MetadataComponentType.getMaximum(componentType),
      ).toExponential(9);
      result = `max(-1.0, f32(${result}) / ${maximum})`;
    } else if (transform && integer) {
      result = `f32(${result})`;
    }
    components.push(result);
  }
  let decoded = `${type}(${components.join(", ")})`;
  if (transform) {
    const scale = metadataLiteral(property.scale, type, count);
    const offset = metadataLiteral(property.offset, type, count);
    decoded = `${decoded} * ${scale} + ${offset}`;
  }
  const functionName = `readCustomMetadata_${name}`;
  declarations.push(`
    fn ${functionName}(texel: vec4f) -> ${type} {
      return ${decoded};
    }
  `);
  return { type, count, value: `${functionName}(${sample})` };
}

/** Converts a property attribute supplied by the native vertex buffer. @private */
export function decodeMetadataAttribute(property, input, attribute) {
  const { components: count, type: inputType } = attribute;
  if (!property.hasValueTransform) {
    return { type: inputType, count, value: input };
  }
  const type = count === 1 ? "f32" : `vec${count}f`;
  const scale = metadataLiteral(property.scale, type, count);
  const offset = metadataLiteral(property.offset, type, count);
  const value = `${type}(${input}) * ${scale} + ${offset}`;
  return { type, count, value };
}

/**
 * Builds a WGSL value for metadata fields that are constant across a primitive.
 * @private
 */
export default function createMetadataConstants(
  source,
  fields,
  shape,
  name,
  declarations,
) {
  const result = [];
  const properties = [];
  for (const { specName, shaderName, type } of fields) {
    const fieldType =
      type === "float"
        ? shape.count === 1
          ? "f32"
          : `vec${shape.count}f`
        : shape.type;
    properties.push(`${shaderName}: ${fieldType},`);
    result.push(metadataLiteral(source[specName], fieldType, shape.count));
  }
  declarations.push(`struct ${name} { ${properties.join("\n")} }`);
  return { type: name, value: `${name}(${result.join(", ")})` };
}
