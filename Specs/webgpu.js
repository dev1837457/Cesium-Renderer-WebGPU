import { Context } from "@cesium/engine";

/**
 * Initializes the shared device used by synchronous fixtures in browser specs.
 */
export function installWebGPUSetup(env, required = false) {
  let activeSpec;
  let deviceLoss;

  env.addReporter({
    specStarted(result) {
      activeSpec = result.fullName;
    },
    specDone() {
      activeSpec = undefined;
    },
  });

  env.beforeAll(async function () {
    if (await navigator.gpu?.requestAdapter()) {
      const options = await Context.requestDeviceOptions();
      window.webgpuSpecContextOptions = { ...options, ownsDevice: false };
      options.device.lost.then(({ reason, message }) => {
        deviceLoss = `Shared WebGPU device lost during ${activeSpec ?? "suite setup or cleanup"} (${reason}): ${message}`;
      });
    } else if (required) {
      throw new Error("This test run requires a WebGPU adapter.");
    }
  });

  env.afterEach(function () {
    if (deviceLoss !== undefined) {
      const message = deviceLoss;
      deviceLoss = undefined;
      throw new Error(message);
    }
  });
}

/**
 * Marks browser specs pending when WebGPU is unavailable.
 */
export async function requireWebGPU() {
  if (!(await navigator.gpu?.requestAdapter())) {
    pending("A WebGPU adapter is required.");
  }
}

/**
 * Runs an asynchronous GPU operation and reports any validation error.
 */
export async function withWebGPUValidation(context, action) {
  const { device } = context;
  device.pushErrorScope("validation");
  let result;
  let validationError;
  try {
    result = await action();
  } finally {
    context.abortFrame();
    validationError = await device.popErrorScope();
  }
  if (validationError) {
    throw new Error(validationError.message);
  }
  return result;
}

/**
 * Encodes commands and asynchronously reads their target.
 */
export function readWebGPUPixels(context, encode, options) {
  return withWebGPUValidation(context, async () => {
    context.beginFrame();
    encode();
    return context.readPixels(options);
  });
}

function renderScene(scene, time) {
  if (scene.renderForSpecs !== undefined) {
    scene.renderForSpecs(time);
  } else {
    scene.initializeFrame();
    scene.render(time);
  }
}

/**
 * Renders and waits for GPU completion before a polling fixture submits its next frame.
 */
export async function renderWebGPUFrame(scene, time) {
  renderScene(scene, time);
  await scene.context.device.queue.onSubmittedWorkDone();
}

/**
 * Reads the canvas rendered by a scene before submitting its frame.
 */
export function readWebGPUScenePixels(scene, options, time) {
  const { context } = scene;
  return withWebGPUValidation(context, async () => {
    const endFrame = context.endFrame;
    let pixels;
    context.endFrame = function () {
      this.endFrame = endFrame;
      pixels = this.readPixels(options);
    };

    try {
      renderScene(scene, time);
      if (pixels === undefined) {
        throw new Error("The scene did not render a frame for readback.");
      }
      return await pixels;
    } finally {
      context.endFrame = endFrame;
    }
  });
}

/**
 * Runs readback assertions on a larger canvas and restores its original size.
 */
export async function withWebGPUCanvasSize(scene, width, height, action) {
  const { canvas } = scene;
  const originalWidth = canvas.width;
  const originalHeight = canvas.height;
  canvas.width = width;
  canvas.height = height;
  try {
    return await action();
  } finally {
    canvas.width = originalWidth;
    canvas.height = originalHeight;
  }
}

/**
 * Compares color channels using the original renderer spec tolerances.
 */
export function expectWebGPUPixels(actual, expected, epsilon = 0) {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) {
    expect(Math.abs(actual[i] - expected[i])).toBeLessThanOrEqual(epsilon);
  }
}
