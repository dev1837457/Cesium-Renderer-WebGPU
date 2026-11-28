import { Color } from "@cesium/core";
import Material from "./Material.js";

const materialModes = {
  [Material.ColorType]: 0,
  [Material.PolylineDashType]: 1,
  [Material.PolylineOutlineType]: 2,
  [Material.PolylineGlowType]: 3,
  [Material.PolylineArrowType]: 4,
};

/**
 * Packs the stock polyline appearance shared by primitives and collections.
 * @private
 */
export default function packPolylineMaterial(
  material,
  values,
  optionsIndex,
  colorIndex,
) {
  const uniforms = material.uniforms;
  const mode = materialModes[material.type];
  values[optionsIndex] = mode ?? 0;
  switch (mode) {
    case 1:
      values[optionsIndex + 1] = uniforms.dashLength;
      values[optionsIndex + 2] = uniforms.dashPattern;
      break;
    case 2:
      values[optionsIndex + 1] = uniforms.outlineWidth;
      break;
    case 3:
      values[optionsIndex + 1] = uniforms.glowPower;
      values[optionsIndex + 2] = uniforms.taperPower;
      break;
  }
  Color.pack(uniforms.color ?? Color.WHITE, values, colorIndex);
  Color.pack(
    uniforms.outlineColor ?? uniforms.gapColor ?? Color.TRANSPARENT,
    values,
    colorIndex + 4,
  );
}

export function isPolylineMaterial(material) {
  return (
    material !== undefined &&
    material.fabric.components === undefined &&
    material.fabric.source === undefined &&
    Object.hasOwn(materialModes, material.type)
  );
}
