/*global __karma__*/
import customizeJasmine from "./customizeJasmine.js";
import { createBaseMatchers } from "./createBaseMatchers.js";
import { createRendererMatchers } from "./createRendererMatchers.js";
import { createAsyncMatchers } from "./createAsyncMatchers.js";
import { installWebGPUSetup } from "./webgpu.js";

let includeCategory = "";
let excludeCategory = "";
let release = false;
let debugCanvasWidth;
let debugCanvasHeight;

if (__karma__.config.args) {
  includeCategory = __karma__.config.args[0];
  excludeCategory = __karma__.config.args[1];
  release = __karma__.config.args[2];
  debugCanvasWidth = __karma__.config.args[3];
  debugCanvasHeight = __karma__.config.args[4];
}

if (release) {
  window.CESIUM_BASE_URL = "base/Build/Cesium";
} else {
  window.CESIUM_BASE_URL = "base/Build/CesiumUnminified";
}

jasmine.DEFAULT_TIMEOUT_INTERVAL = 30000;

const env = jasmine.getEnv();
installWebGPUSetup(env, __karma__.config.args?.[5] === true);
env.beforeEach(function () {
  const debug = !release;
  env.addMatchers({
    ...createBaseMatchers(debug),
  });
  env.addAsyncMatchers({
    ...createAsyncMatchers(debug),
    ...createRendererMatchers(),
  });
});
customizeJasmine(env, {
  includeCategory,
  excludeCategory,
  release,
  debugCanvasWidth,
  debugCanvasHeight,
});
