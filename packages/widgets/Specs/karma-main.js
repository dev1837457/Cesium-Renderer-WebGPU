/*global __karma__*/
import customizeJasmine from "../../../Specs/customizeJasmine.js";
import { createBaseMatchers } from "../../../Specs/createBaseMatchers.js";
import { createRendererMatchers } from "../../../Specs/createRendererMatchers.js";
import { createAsyncMatchers } from "../../../Specs/createAsyncMatchers.js";
import { installWebGPUSetup } from "../../../Specs/webgpu.js";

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

// Widgets has no runtime assets of its own; resolve engine's instead.
window.CESIUM_BASE_URL = "base/packages/engine/Build";

jasmine.DEFAULT_TIMEOUT_INTERVAL = 30000;

const env = jasmine.getEnv();
installWebGPUSetup(env);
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
