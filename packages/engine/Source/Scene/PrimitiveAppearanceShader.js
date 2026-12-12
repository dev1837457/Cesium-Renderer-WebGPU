import CubeMap from "../Renderer/CubeMap.js";
import Texture from "../Renderer/Texture.js";
import Material from "./Material.js";
import createCustomShaderUniforms from "./Model/CustomShaderUniforms.js";

/**
 * Inserts optional WGSL appearance callbacks into a primitive's drawing,
 * picking, and shadow passes.
 * @private
 */
function createPrimitiveAppearanceShader(appearance, firstBinding) {
  const vertex = appearance._customVertexShaderSource;
  const fragment = appearance._customFragmentShaderSource;
  if (vertex === undefined && fragment === undefined) {
    return undefined;
  }

  const uniforms = {};
  const uniformMap = {};
  for (const [name, value] of Object.entries(appearance.uniforms ?? {})) {
    const type =
      value instanceof Texture
        ? "sampler2D"
        : value instanceof CubeMap
          ? "samplerCube"
          : Material._getUniformType(value);
    uniforms[name] = { type };
    uniformMap[name] = () => {
      const current = appearance.uniforms[name];
      return current?.value ?? current;
    };
  }
  const bindings = createCustomShaderUniforms(
    { uniforms, uniformMap },
    `${vertex ?? ""}\n${fragment ?? ""}`,
    firstBinding,
    "appearanceUniforms",
  );
  return {
    source: `
      struct PrimitiveVertexInput {
        position: vec3f,
        uv: vec2f,
        color: vec4f,
        instanceIndex: u32,
      }
      struct PrimitiveFragmentInput {
        color: vec4f,
        uv: vec2f,
        positionEC: vec3f,
        positionRelativeToEye: vec3f,
        instanceIndex: u32,
        pointCoord: vec2f,
      }
      ${bindings.source}
      ${vertex ?? ""}
      ${fragment ?? ""}
    `,
    hasVertex: vertex !== undefined,
    hasPointVisibility: /\bfn\s+pointVisible\s*\(/.test(vertex ?? ""),
    hasFragment: fragment !== undefined,
    bind: bindings.bind,
  };
}

export default createPrimitiveAppearanceShader;
