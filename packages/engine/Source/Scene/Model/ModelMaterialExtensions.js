import { Cartesian3, Matrix3, Matrix4 } from "@cesium/core";
import materialExtensions from "../../Shaders/WebGPU/ModelMaterialExtensions.js";
import {
  declareSampler,
  declareTexture,
  declareUniform,
} from "./ModelShaderBindings.js";

const transformScratch = new Matrix4();

function createModelMaterialExtensions(
  resources,
  textureCoordinate,
  firstBinding,
  lit,
  authoredTangent,
) {
  const material = resources.runtimePrimitive.primitive.material;
  const { specular, specularGlossiness, clearcoat, anisotropy } =
    material ?? {};
  if (!lit || !(specular || specularGlossiness || clearcoat || anisotropy)) {
    return {
      source: "",
      nextBinding: firstBinding,
    };
  }

  const textureOptions = [
    [
      "u_specularTexture",
      specular?.specularTexture,
      (sample) => `specular.a *= ${sample}.a;`,
    ],
    [
      "u_specularColorTexture",
      specular?.specularColorTexture,
      (sample) =>
        `specular = vec4f(specular.rgb * srgbToLinear(${sample}.rgb), specular.a);`,
    ],
    [
      "u_specularGlossinessTexture",
      specularGlossiness?.specularGlossinessTexture,
      (sample) =>
        `let texel = ${sample}; glossiness *= vec4f(srgbToLinear(texel.rgb), texel.a);`,
    ],
    [
      "u_clearcoatTexture",
      clearcoat?.clearcoatTexture,
      (sample) => `clearcoat.x *= ${sample}.r;`,
    ],
    [
      "u_clearcoatRoughnessTexture",
      clearcoat?.clearcoatRoughnessTexture,
      (sample) => `clearcoat.y *= ${sample}.g;`,
    ],
    [
      "u_clearcoatNormalTexture",
      clearcoat?.clearcoatNormalTexture,
      (sample, uv) => `
      let coatSample = ${sample}.rgb * 2.0 - 1.0;
      coatNormal = normalize(tangentFrame(input, geometryNormal, ${uv}) * vec3f(coatSample.xy * clearcoat.z, coatSample.z));`,
    ],
    [
      "u_anisotropyTexture",
      anisotropy?.anisotropyTexture,
      (sample) => `
      let directionSample = ${sample}.rgb;
      anisotropyDirection = directionSample.rg * 2.0 - 1.0;
      anisotropy *= directionSample.b;`,
    ],
  ];
  const samples = [];
  const textures = [];
  const uniformBinding = firstBinding++;
  const bindings = [
    declareUniform(uniformBinding, "extensions", "MaterialExtensionUniforms"),
  ];
  let anisotropyUv = "vec2f(0.0)";
  for (const [uniform, texture, sample] of textureOptions) {
    if (texture === undefined || resources.uniformMap[uniform] === undefined) {
      continue;
    }
    const input = textureCoordinate(texture.texCoord ?? 0);
    if (input === undefined) {
      continue;
    }
    const index = textures.length;
    const name = `extensionTexture${index}`;
    const binding = firstBinding;
    firstBinding += 2;
    textures.push({ uniform, binding });
    bindings.push(
      declareTexture(binding, name),
      declareSampler(binding + 1, `${name}Sampler`),
    );
    const uv = `extensionUv${index}`;
    samples.push(
      `let ${uv} = (extensions.transforms[${index}] * vec4f(input.${input}, 1.0, 0.0)).xy;`,
    );
    const expression = `textureSample(${name}, ${name}Sampler, vec2f(${uv}.x, 1.0 - ${uv}.y))`;
    samples.push(sample(expression, uv));
    if (uniform === "u_anisotropyTexture") {
      anisotropyUv = uv;
    }
  }
  if (anisotropy !== undefined && anisotropyUv === "vec2f(0.0)") {
    const input = textureCoordinate(0);
    if (input !== undefined) {
      anisotropyUv = `input.${input}`;
    }
  }

  const usesGlossiness = specularGlossiness !== undefined;
  const source = materialExtensions
    .replace("MATERIAL_TEXTURE_COUNT", String(Math.max(1, textures.length)))
    .replace("SAMPLE_MATERIAL_EXTENSIONS", samples.join("\n"))
    .replace("ANISOTROPY_UV", anisotropyUv)
    .replace("MODEL_AUTHORED_EXTENSION_TANGENT", authoredTangent)
    .replace("USE_SPECULAR_GLOSSINESS", String(usesGlossiness));
  const shader = `
    ${bindings.map(({ source }) => source).join("\n")}
    ${source}
  `;

  const packed = new Float32Array(16 + Math.max(1, textures.length) * 16);
  return {
    source: shader,
    bindings,
    usesGlossiness,
    enabled: true,
    nextBinding: firstBinding,
    bind(context, uniforms, entries) {
      Cartesian3.pack(
        uniforms.u_specularColorFactor?.() ??
          specular?.specularColorFactor ??
          Cartesian3.ONE,
        packed,
        0,
      );
      packed[3] = usesGlossiness
        ? 1.0
        : (uniforms.u_specularFactor?.() ?? specular?.specularFactor ?? 1.0);
      Cartesian3.pack(
        (usesGlossiness ? uniforms.u_specularFactor?.() : undefined) ??
          specularGlossiness?.specularFactor ??
          Cartesian3.ONE,
        packed,
        4,
      );
      packed[7] =
        uniforms.u_glossinessFactor?.() ??
        specularGlossiness?.glossinessFactor ??
        1.0;
      packed[8] =
        uniforms.u_clearcoatFactor?.() ?? clearcoat?.clearcoatFactor ?? 0.0;
      packed[9] =
        uniforms.u_clearcoatRoughnessFactor?.() ??
        clearcoat?.clearcoatRoughnessFactor ??
        0.0;
      packed[10] =
        uniforms.u_clearcoatNormalTextureScale?.() ??
        clearcoat?.clearcoatNormalTexture?.scale ??
        1.0;
      const angle = anisotropy?.anisotropyRotation ?? 0.0;
      packed[12] = Math.cos(angle);
      packed[13] = Math.sin(angle);
      packed[14] = anisotropy?.anisotropyStrength ?? 0.0;
      for (const [index, { uniform, binding }] of textures.entries()) {
        const transform =
          uniforms[`${uniform}Transform`]?.() ?? Matrix3.IDENTITY;
        Matrix4.pack(
          Matrix4.fromRotationTranslation(
            transform,
            Cartesian3.ZERO,
            transformScratch,
          ),
          packed,
          16 + index * 16,
        );
        const texture = uniforms[uniform]();
        entries.push(
          { binding, resource: texture.view },
          { binding: binding + 1, resource: texture.gpuSampler },
        );
      }
      const buffer = context.allocateUniformBuffer(packed);
      entries.push({
        binding: uniformBinding,
        resource: buffer,
      });
    },
  };
}

export default createModelMaterialExtensions;
