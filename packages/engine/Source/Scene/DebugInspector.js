import { Color } from "@cesium/core";
import Buffer from "../Renderer/Buffer.js";
import DrawCommand from "../Renderer/DrawCommand.js";

function getDebugProgram(program, context) {
  const { fragmentShaderSource: source, fragmentShaderEntryPoint: entry } =
    program;
  if (source === undefined) {
    return program;
  }

  const signature = new RegExp(
    `@fragment\\s+fn\\s+${entry}\\s*\\(([\\s\\S]*?)\\)\\s*->\\s*([^{}]+)\\{`,
  );
  const match = signature.exec(source);
  if (match === null) {
    return program;
  }

  const [, parameters, output] = match;
  const removeAttributes = (text) =>
    text.replace(/@\w+\([^)]*\)\s*/g, "").trim();
  const plainParameters = removeAttributes(parameters);
  const returnType = removeAttributes(output);
  const args = Array.from(
    plainParameters.matchAll(/(\w+)\s*:/g),
    ([, name]) => name,
  ).join(", ");

  let tintOutput;
  if (/^vec4(?:f|<f32>)$/.test(returnType) && output.includes("@location")) {
    tintOutput = "result = vec4f(result.rgb * debugTint.rgb, result.a);";
  } else {
    const structure = new RegExp(`struct\\s+${returnType}\\s*\\{([^}]+)\\}`);
    const members = structure.exec(source)?.[1];
    tintOutput = Array.from(
      members?.matchAll(/@location\(\d+\)\s+(\w+)\s*:\s*vec4(?:f|<f32>)/g) ??
        [],
      ([, name]) => name,
    )
      .filter(
        (name) =>
          returnType !== "TranslucencyOutput" || name === "accumulation",
      )
      .map(
        (name) =>
          `result.${name} = vec4f(result.${name}.rgb * debugTint.rgb, result.${name}.a);`,
      )
      .join("\n");
    if (tintOutput.length === 0) {
      return program;
    }
  }

  const layouts = program._options.bindGroupLayouts;
  const sources = `${program.vertexShaderSource}\n${source}`;
  const usedGroups = Array.from(
    sources.matchAll(/@group\s*\(\s*(\d+)\s*\)/g),
    ([, index]) => Number(index),
  );
  const group = layouts?.length ?? Math.max(-1, ...usedGroups) + 1;
  if (group >= context.device.limits.maxBindGroups) {
    return program;
  }

  const originalEntry = match[0];
  const helper = `fn debugFragment(${plainParameters}) -> ${returnType} {`;
  const debugSource = `${source.replace(signature, () => helper)}
    @group(${group}) @binding(0) var<uniform> debugTint: vec4f;
    ${originalEntry}
      var result = debugFragment(${args});
      ${tintOutput}
      return result;
    }
  `;
  const options = {
    fragmentShaderSource: debugSource,
    getBindGroups(pipeline, command, context) {
      const bindGroups =
        program.getBindGroups?.(pipeline, command, context) ?? [];
      const buffer = Buffer.createUniformBuffer({
        context,
        typedArray: command.uniformMap.debugTint(),
      });
      context.destroyAfterFrame(buffer);
      bindGroups[group] = context.device.createBindGroup({
        layout: pipeline.getBindGroupLayout(group),
        entries: [{ binding: 0, resource: { buffer: buffer._getBuffer() } }],
      });
      return bindGroups;
    },
  };
  if (layouts !== undefined) {
    const tintLayout = context.device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: {} },
      ],
    });
    options.bindGroupLayouts = [...layouts, tintLayout];
  }
  return program.getDerivedProgram("debugTint", options);
}

/** @private */
function DebugInspector() {}

const scratchCommand = new DrawCommand();
const scratchTint = new Float32Array(4);

DebugInspector.prototype.executeDebugShowFrustumsCommand = function (
  scene,
  command,
  passState,
) {
  const debugProgram =
    command.shaderProgram._derivedPrograms?.get("debugTint") ??
    getDebugProgram(command.shaderProgram, scene.context);
  if (debugProgram === command.shaderProgram) {
    command.execute(scene.context, passState);
    return;
  }

  let color = Color.WHITE;
  if (scene.debugShowCommands) {
    command._debugColor ??= Color.fromRandom();
    color = command._debugColor;
  }
  Color.pack(color, scratchTint);
  if (scene.debugShowFrustums) {
    const overlaps = command.debugOverlappingFrustums;
    scratchTint[0] *= overlaps & 1 ? 1.0 : 0.0;
    scratchTint[1] *= overlaps & 2 ? 1.0 : 0.0;
    scratchTint[2] *= overlaps & 4 ? 1.0 : 0.0;
  }
  const debugCommand = DrawCommand.shallowClone(command, scratchCommand);
  debugCommand.shaderProgram = debugProgram;
  debugCommand.uniformMap = {
    ...command.uniformMap,
    debugTint: () => scratchTint,
  };
  debugCommand.execute(scene.context, passState);
};

export default DebugInspector;
