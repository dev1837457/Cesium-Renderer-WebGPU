import { WebGLConstants } from "@cesium/core";
import DrawCommand from "./DrawCommand.js";
import RenderState from "./RenderState.js";
import ShaderProgram from "./ShaderProgram.js";

const clearValues = /* wgsl */ `
struct ClearValues {
  color: vec4f,
  depth: f32,
}
@group(0) @binding(0) var<uniform> values: ClearValues;
`;

const vertexSource = /* wgsl */ `
${clearValues}

@vertex fn main(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  let uv = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
  return vec4f(uv * 2.0 - 1.0, values.depth, 1.0);
}
`;

function createFragmentSource(formats) {
  if (formats.length === 0) {
    return "@fragment fn main() {}";
  }
  const types = formats.map((format) => {
    if (format.endsWith("uint")) {
      return "vec4u";
    }
    return format.endsWith("sint") ? "vec4i" : "vec4f";
  });
  const fields = types.map(
    (type, index) => `@location(${index}) color${index}: ${type},`,
  );
  const values = types.map((type) => `${type}(values.color)`);
  return /* wgsl */ `
${clearValues}
struct ClearOutput {
  ${fields.join("\n  ")}
}

@fragment fn main() -> ClearOutput {
  return ClearOutput(${values.join(", ")});
}
`;
}

const noColorWrites = { red: false, green: false, blue: false, alpha: false };
const replaceStencil = { zPass: WebGLConstants.REPLACE };

const clearShaders = new WeakMap();

function bindClearValues(pipeline, command, context) {
  return [
    context.getSharedUniformBindGroup(pipeline, command.uniformMap.values),
  ];
}

function getClearShader(context, formats) {
  let shaders = clearShaders.get(context);
  if (shaders === undefined) {
    shaders = new Map();
    clearShaders.set(context, shaders);
  }
  const key = formats.join(",");
  let shader = shaders.get(key);
  if (shader === undefined) {
    // Keep the program and its pipelines alive until the context is destroyed.
    shader = ShaderProgram.fromCache({
      context,
      vertexShaderSource: vertexSource,
      fragmentShaderSource: createFragmentSource(formats),
      bindingKey: "clear-values",
      getBindGroups: bindClearValues,
    });
    shaders.set(key, shader);
  }
  return shader;
}

/**
 * Draws a clear rectangle when the pass load operation would overwrite protected pixels.
 * @private
 */
function clearFramebuffer(
  context,
  framebuffer,
  frame,
  clear,
  state,
  scissorTest,
) {
  const color = clear.color;
  const colorFormats =
    color === undefined ? [] : frame.colors.map(({ format }) => format);
  const stencilEnabled =
    clear.stencil !== undefined &&
    frame.depth?.format.includes("stencil") === true;
  const depthEnabled =
    clear.depth !== undefined &&
    frame.depth?.format.startsWith("depth") === true;
  const values = new Float32Array([
    color?.red ?? 0,
    color?.green ?? 0,
    color?.blue ?? 0,
    color?.alpha ?? 0,
    clear.depth ?? 0,
    0,
    0,
    0,
  ]);
  const renderState = new RenderState({
    scissorTest,
    colorMask: color === undefined ? noColorWrites : state?.colorMask,
    depthTest: { enabled: depthEnabled, func: WebGLConstants.ALWAYS },
    depthMask: depthEnabled,
    stencilMask: state?.stencilMask,
    stencilTest: {
      enabled: stencilEnabled,
      reference: clear.stencil,
      frontOperation: replaceStencil,
      backOperation: replaceStencil,
    },
  });
  new DrawCommand({
    framebuffer,
    count: 3,
    renderState,
    shaderProgram: getClearShader(context, colorFormats),
    uniformMap: { values },
  }).execute(context);
}

export default clearFramebuffer;
