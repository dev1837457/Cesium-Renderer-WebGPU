"use strict";

module.exports = [
  "--use-gl=angle",
  "--use-angle=swiftshader",
  "--enable-unsafe-swiftshader",
  ...(process.platform === "linux"
    ? [
        // Keep Linux canvas compositing on the same software Vulkan backend
        // as WebGPU. See https://issues.chromium.org/issues/575926500.
        "--use-vulkan=swiftshader",
        "--enable-features=Vulkan",
        "--disable-vulkan-surface",
      ]
    : ["--use-webgpu-adapter=swiftshader"]),
];
