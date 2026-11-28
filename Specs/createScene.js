import {
  Cartesian2,
  Clock,
  ClockStep,
  clone,
  defined,
  JulianDate,
} from "@cesium/core";
import { Scene, SharedContext } from "@cesium/engine";
import createCanvas from "./createCanvas.js";
import { requireWebGPU } from "./webgpu.js";

/**
 * A {@link Scene} with additional functions for specs.
 * @typedef {Scene & {
 *   destroyForSpecs: function(): void,
 *   renderForSpecs: function(JulianDate=): void,
 *   pickForSpecs: function(): Promise<object>
 * }} SpecScene
 */

/**
 * Creates a scene for specs, rendering to a new canvas.
 *
 * @param {object} [options] Options passed to the {@link Scene} constructor.
 * @returns {SpecScene} The scene.
 */
function createScene(options) {
  const sceneOptions = createSpecSceneOptions(options);
  if (!(sceneOptions.contextOptions instanceof SharedContext)) {
    sceneOptions.contextOptions = {
      ...window.webgpuSpecContextOptions,
      ...sceneOptions.contextOptions,
    };
  }
  try {
    return configureSpecScene(new Scene(sceneOptions), sceneOptions);
  } catch (error) {
    if (options?.canvas === undefined) {
      sceneOptions.canvas.remove();
    }
    throw error;
  }
}

export async function createWebGPUScene(options) {
  await requireWebGPU();
  const sceneOptions = createSpecSceneOptions(options);
  try {
    return configureSpecScene(await Scene.create(sceneOptions), sceneOptions);
  } catch (error) {
    if (options?.canvas === undefined) {
      sceneOptions.canvas.remove();
    }
    throw error;
  }
}

function createSpecSceneOptions(options) {
  options = options ?? {};

  // Render tests can be difficult to debug. Let the caller choose a larger
  // canvas size temporarily. By stepping through a render test, you can see
  // what the camera sees after each render call.
  const debugWidth = window.debugCanvasWidth;
  const debugHeight = window.debugCanvasHeight ?? window.debugCanvasWidth;

  const canvas = defined(options.canvas)
    ? options.canvas
    : createCanvas(debugWidth, debugHeight);
  return {
    ...clone(
      { ...options, canvas: undefined, contextOptions: undefined },
      true,
    ),
    canvas,
    contextOptions:
      options.contextOptions instanceof SharedContext
        ? options.contextOptions
        : { ...options.contextOptions },
  };
}

function configureSpecScene(scene, options) {
  scene.highDynamicRange = false;

  if (
    scene.context.drawingBufferWidth <= 2 ||
    scene.context.drawingBufferHeight <= 2
  ) {
    scene.msaaSamples = 1;
  }

  // Add functions for test
  scene.destroyForSpecs = function () {
    const canvas = this.canvas;
    this.destroy();
    document.body.removeChild(canvas);
  };

  // Starts at a fixed time and advances one 60 fps frame per render, so
  // time-dependent results such as the sun direction do not depend on when
  // the specs run.
  const clock = new Clock({
    currentTime: new JulianDate(2457522.154792),
    clockStep: ClockStep.TICK_DEPENDENT,
    multiplier: 1.0 / 60.0,
    shouldAnimate: true,
  });
  scene.renderForSpecs = function (time) {
    this.initializeFrame();
    this.render(time ?? clock.currentTime);
    clock.tick();
  };

  scene.pickForSpecs = function () {
    return this.pick(new Cartesian2(0, 0));
  };

  scene.rethrowRenderErrors = options.rethrowRenderErrors ?? true;

  return scene;
}
export default createScene;
