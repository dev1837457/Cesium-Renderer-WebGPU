import { Color } from "@cesium/core";
import Buffer from "../Renderer/Buffer.js";
import globeMaterial from "../Shaders/WebGPU/GlobeMaterial.js";
import Material from "./Material.js";
import createSurfaceMaterial, {
  getSurfaceMaterialTextureCount,
} from "./SurfaceMaterial.js";

const terrainMaterials = {
  [Material.ElevationContourType]: {
    shade: "elevationContour(input)",
    pack(values, material, context) {
      Color.pack(material.uniforms.color, values, 0);
      values[8] = material.uniforms.spacing;
      values[9] = material.uniforms.width;
      values[10] = context.uniformState.pixelRatio;
    },
  },
  [Material.ElevationRampType]: {
    shade: "elevationRamp(input)",
    image: "image",
    pack(values, material) {
      values[8] = material.uniforms.minimumHeight;
      values[9] = material.uniforms.maximumHeight;
    },
  },
  [Material.SlopeRampMaterialType]: {
    shade: "slopeRamp(input)",
    image: "image",
  },
  [Material.AspectRampMaterialType]: {
    shade: "aspectRamp(input)",
    image: "image",
  },
  [Material.ElevationBandType]: {
    shade: "elevationBand(input)",
    image: "colors",
    heights: true,
    pack(values, material, context) {
      const texture = material._textures.heights ?? context.defaultTexture;
      values[8] = texture.format === "rgba8unorm" ? 1.0 : 0.0;
    },
  },
  [Material.WaterMaskType]: {
    shade: "colorWaterMask(input, surfaceWaterMask(input.uv.xy))",
    pack(values, material) {
      Color.pack(material.uniforms.waterColor, values, 0);
      Color.pack(material.uniforms.landColor, values, 4);
    },
  },
};

function getGlobeMaterialTextureCount(material) {
  if (material === undefined) {
    return 0;
  }
  const terrain = terrainMaterials[material.type];
  if (terrain !== undefined) {
    return (
      Number(terrain.image !== undefined) + Number(terrain.heights === true)
    );
  }
  return getSurfaceMaterialTextureCount(material);
}

function createGlobeMaterial(material, binding) {
  if (material === undefined) {
    return undefined;
  }
  const terrain = terrainMaterials[material.type];
  if (terrain === undefined) {
    const surface = createSurfaceMaterial(material, binding);
    if (surface === undefined) {
      return undefined;
    }
    const argumentsList = surface.lighting
      ? "input.uv.xy, input.positionEC"
      : "input.uv.xy";
    return {
      source: surface.shader,
      shade: `${surface.functionName}(${argumentsList})`,
      bind(context, entries) {
        surface.bind(context, material, entries, true);
      },
    };
  }

  const { image, heights, shade, pack } = terrain;
  const needsUniforms = pack !== undefined;
  const values = new Float32Array(12);
  const source = `
    @group(0) @binding(${binding}) var<uniform> materialUniforms: GlobeMaterialUniforms;
    @group(0) @binding(${binding + 1}) var materialImage: texture_2d<f32>;
    @group(0) @binding(${binding + 2}) var materialSampler: sampler;
    @group(0) @binding(${binding + 3}) var materialHeights: texture_2d<f32>;
    ${globeMaterial}
  `;
  return {
    source,
    shade,
    bind(context, entries) {
      if (needsUniforms) {
        pack(values, material, context);
        const buffer = Buffer.createUniformBuffer({
          context,
          typedArray: values,
        });
        context.destroyAfterFrame(buffer);
        entries.push({ binding, resource: { buffer: buffer._getBuffer() } });
      }
      if (image !== undefined) {
        const texture = material._textures[image] ?? context.defaultTexture;
        entries.push(
          { binding: binding + 1, resource: texture.view },
          { binding: binding + 2, resource: texture.gpuSampler },
        );
      }
      if (heights) {
        const texture = material._textures.heights ?? context.defaultTexture;
        entries.push({ binding: binding + 3, resource: texture.view });
      }
    },
  };
}

export { getGlobeMaterialTextureCount };
export default createGlobeMaterial;
