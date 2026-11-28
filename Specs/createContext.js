import { Context } from "@cesium/engine";
import createCanvas from "./createCanvas.js";
import createFrameState from "./createFrameState.js";
import { requireWebGPU } from "./webgpu.js";

function createContext(options, canvasWidth, canvasHeight) {
  const canvas = createCanvas(canvasWidth, canvasHeight);
  try {
    return initializeSpecContext(
      new Context(canvas, { ...window.webgpuSpecContextOptions, ...options }),
    );
  } catch (error) {
    canvas.remove();
    throw error;
  }
}

export async function createWebGPUContext(options, canvasWidth, canvasHeight) {
  await requireWebGPU();
  const canvas = createCanvas(canvasWidth, canvasHeight);
  try {
    return initializeSpecContext(await Context.create(canvas, options));
  } catch (error) {
    canvas.remove();
    throw error;
  }
}

function initializeSpecContext(context) {
  const us = context.uniformState;
  us.update(createFrameState(context));

  // Add function for test
  context.destroyForSpecs = function () {
    document.body.removeChild(context.canvas);
    return context.destroy();
  };

  return context;
}
export default createContext;
