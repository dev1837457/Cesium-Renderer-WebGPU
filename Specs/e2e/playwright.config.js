import { defineConfig, devices } from "@playwright/test";
import yargs from "yargs";
import chromiumSoftwareGpuFlags from "../chromiumSoftwareGpuFlags.cjs";

const argv = yargs(process.argv).options({
  "update-snapshots": {
    alias: "u",
    description: "Update test snapshots.",
    type: "boolean",
    default: false,
  },
}).argv;

const baseUrl = `http://localhost:8080`;
const updateSnapshots = argv["update-snapshots"];

let reporter = "line";
if (!process.env.CI) {
  reporter = [
    ["html", { open: "never", outputFolder: "../../Build/Specs/e2e/report" }],
    ["list"],
  ];
}

const defaultViewport = { width: 960, height: 540 };

const useSoftwareGpu = process.env.CESIUM_SOFTWARE_GPU === "1";
const useLinuxSoftwareGpu = useSoftwareGpu && process.platform === "linux";
// Enable Vulkan compositing for headless screenshot capture under Xvfb.
// Keep ANGLE SwiftShader available for the upstream WebGL comparison.
// https://github.com/visgl/luma.gl/issues/2874
const linuxSoftwareGpuArgs = [
  "--use-gl=angle",
  "--use-angle=swiftshader",
  "--enable-unsafe-swiftshader",
  "--ignore-gpu-blocklist",
  "--enable-gpu",
  "--enable-features=Vulkan",
  "--use-vulkan=swiftshader",
];

/**
 * @see https://playwright.dev/docs/test-configuration
 */
export default defineConfig({
  testDir: ".",
  outputDir: "../../Build/Specs/e2e/artifacts",
  forbidOnly: !!process.env.CI,
  retries: updateSnapshots ? 0 : 1,
  fullyParallel: false,
  workers: 1,
  reporter: reporter,
  use: {
    baseURL: baseUrl,
    trace: "on-first-retry",
    viewport: defaultViewport,
  },
  expect: {
    timeout: 10000,
    toHaveScreenshot: {
      threshold: 0.25,
      maxDiffPixelRatio: 0.02,
    },
  },
  updateSnapshots: updateSnapshots
    ? "all"
    : process.env.CI
      ? "none"
      : "missing",

  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        channel: useLinuxSoftwareGpu ? undefined : "chromium",
        viewport: defaultViewport,
        launchOptions: {
          args: [
            "--enable-unsafe-webgpu",
            ...(useLinuxSoftwareGpu ? linuxSoftwareGpuArgs : []),
            ...(useSoftwareGpu && !useLinuxSoftwareGpu
              ? chromiumSoftwareGpuFlags
              : []),
          ],
        },
      },
    },
    {
      name: "webkit",
      use: {
        ...devices["Desktop Safari"],
        viewport: defaultViewport,
      },
    },
  ],

  webServer: {
    // this runs the full dev server and sandcastle server for the standalone page tests
    // this can _not_ run at the same time as local dev. This is a limitation to avoid having yet
    // another build of sandcastle locally.
    command: "npm run start -- --production",
    url: baseUrl,
    reuseExistingServer: false,
  },
});
