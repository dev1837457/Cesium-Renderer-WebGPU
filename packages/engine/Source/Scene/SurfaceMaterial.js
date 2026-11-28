import { Cartesian3, Color } from "@cesium/core";
import Buffer from "../Renderer/Buffer.js";
import surfaceMaterial from "../Shaders/WebGPU/SurfaceMaterial.js";
import waterNoise from "../Shaders/WebGPU/WaterNoise.js";
import Material from "./Material.js";
import createFabricMaterial, {
  getFabricMaterialTextureCount,
} from "./FabricMaterial.js";
import SceneMode from "./SceneMode.js";

function packColors(values, color, secondaryColor) {
  Color.pack(color, values, 0);
  if (secondaryColor !== undefined) {
    Color.pack(secondaryColor, values, 4);
  }
}

function packImage(values, uniforms) {
  packColors(values, uniforms.color ?? Color.WHITE);
  values[8] = uniforms.repeat.x;
  values[9] = uniforms.repeat.y;
  const channels = uniforms.channels ?? uniforms.channel ?? "rgb";
  for (let index = 0; index < channels.length; index++) {
    values[12 + index] = "rgba".indexOf(channels[index]);
  }
}

function packPattern(values, uniforms) {
  packColors(values, uniforms.lightColor, uniforms.darkColor);
  values[8] = uniforms.repeat.x;
  values[9] = uniforms.repeat.y;
}

const materialTypes = {
  [Material.ColorType]: {
    functionName: "materialColor",
    pack: (values, uniforms) => packColors(values, uniforms.color),
  },
  [Material.ImageType]: {
    functionName: "materialImageColor",
    pack: packImage,
    image: true,
  },
  [Material.DiffuseMapType]: {
    functionName: "materialImageChannels",
    pack: packImage,
    image: true,
  },
  [Material.EmissionMapType]: {
    functionName: "materialImageChannels",
    pack: packImage,
    image: true,
  },
  [Material.AlphaMapType]: {
    functionName: "materialAlphaMap",
    pack: packImage,
    image: true,
  },
  [Material.SpecularMapType]: {
    functionName: "materialSpecularMap",
    pack: packImage,
    image: true,
    lighting: true,
  },
  [Material.BumpMapType]: {
    functionName: "materialBumpMap",
    pack(values, uniforms) {
      packImage(values, uniforms);
      values[10] = uniforms.strength;
    },
    image: true,
    lighting: true,
  },
  [Material.NormalMapType]: {
    functionName: "materialNormalMap",
    pack(values, uniforms) {
      packImage(values, uniforms);
      values[10] = uniforms.strength;
    },
    image: true,
    lighting: true,
  },
  [Material.WaterType]: {
    functionName: "materialWater",
    pack(values, uniforms, context) {
      packColors(values, uniforms.baseWaterColor, uniforms.blendColor);
      values[8] = uniforms.frequency;
      values[9] =
        uniforms.animationSpeed * context.uniformState.frameState.frameNumber;
      values[10] = uniforms.amplitude;
      values[11] = uniforms.specularIntensity;
      values[12] = uniforms.fadeFactor;
    },
    image: true,
    water: true,
    lighting: true,
  },
  [Material.RimLightingType]: {
    functionName: "materialRimLighting",
    pack(values, uniforms) {
      packColors(values, uniforms.color, uniforms.rimColor);
      values[8] = uniforms.width;
    },
    lighting: true,
  },
  [Material.CheckerboardType]: {
    functionName: "materialCheckerboard",
    pack: packPattern,
  },
  [Material.DotType]: {
    functionName: "materialDot",
    pack: packPattern,
  },
  [Material.StripeType]: {
    functionName: "materialStripe",
    pack(values, uniforms) {
      packColors(values, uniforms.evenColor, uniforms.oddColor);
      values[8] = uniforms.repeat;
      values[9] = uniforms.offset;
      values[12] = Number(uniforms.horizontal);
    },
  },
  [Material.GridType]: {
    functionName: "materialGrid",
    pack(values, uniforms, context) {
      packColors(values, uniforms.color);
      const pixelRatio = context.uniformState.pixelRatio;
      values[8] = uniforms.lineCount.x;
      values[9] = uniforms.lineCount.y;
      values[12] = uniforms.lineThickness.x * pixelRatio - 1;
      values[13] = uniforms.lineThickness.y * pixelRatio - 1;
      values[14] = uniforms.cellAlpha;
      values[16] = uniforms.lineOffset.x;
      values[17] = uniforms.lineOffset.y;
    },
  },
  [Material.FadeType]: {
    functionName: "materialFade",
    pack(values, uniforms) {
      packColors(values, uniforms.fadeInColor, uniforms.fadeOutColor);
      values[8] = uniforms.time.x;
      values[9] = uniforms.time.y;
      values[10] = uniforms.maximumDistance;
      values[12] = Number(uniforms.fadeDirection.x);
      values[13] = Number(uniforms.fadeDirection.y);
      values[14] = Number(uniforms.repeat);
    },
  },
};

const values = new Float32Array(28);

/**
 * Supplies the WGSL material function and its bindings to a surface shader.
 * @private
 */
function createSurfaceMaterial(material, binding) {
  if (material === undefined) {
    return undefined;
  }
  const { type, fabric } = material;
  if (
    fabric.components !== undefined ||
    fabric.source !== undefined ||
    !Object.hasOwn(materialTypes, type)
  ) {
    return createFabricMaterial(material, binding);
  }
  const { functionName, pack, image, water, lighting } = materialTypes[type];
  const shader = `
    @group(0) @binding(${binding}) var<uniform> materialUniforms: MaterialUniforms;
    @group(0) @binding(${binding + 1}) var materialImage: texture_2d<f32>;
    @group(0) @binding(${binding + 2}) var materialSampler: sampler;
    @group(0) @binding(${binding + 3}) var waterNormalMap: texture_2d<f32>;
    @group(0) @binding(${binding + 4}) var waterNormalSampler: sampler;
    ${waterNoise}
    ${surfaceMaterial}
  `;
  return {
    shader,
    functionName,
    nextBinding: binding + 5,
    lighting,
    bind(context, material, entries, flat = false) {
      pack(values, material.uniforms, context);
      if (lighting) {
        const state = context.uniformState;
        Cartesian3.pack(state.lightDirectionEC, values, 20);
        values[23] = Number(flat);
        Cartesian3.pack(state.lightColor, values, 24);
        values[27] = Number(state.frameState.mode === SceneMode.SCENE3D);
      }
      const buffer = Buffer.createUniformBuffer({
        context,
        typedArray: values,
      });
      context.destroyAfterFrame(buffer);
      entries.push({ binding, resource: { buffer: buffer._getBuffer() } });
      if (image) {
        const texture =
          material._textures[water ? "specularMap" : "image"] ??
          context.defaultTexture;
        entries.push(
          { binding: binding + 1, resource: texture.view },
          { binding: binding + 2, resource: texture.gpuSampler },
        );
      }
      if (water) {
        const normalMap =
          material._textures.normalMap ?? context.defaultTexture;
        entries.push(
          { binding: binding + 3, resource: normalMap.view },
          { binding: binding + 4, resource: normalMap.gpuSampler },
        );
      }
    },
  };
}

export function getSurfaceMaterialTextureCount(material) {
  const description = materialTypes[material.type];
  if (
    description === undefined ||
    material.fabric.components !== undefined ||
    material.fabric.source !== undefined
  ) {
    return getFabricMaterialTextureCount(material);
  }
  return (
    Number(description.image === true) + Number(description.water === true)
  );
}

export default createSurfaceMaterial;
