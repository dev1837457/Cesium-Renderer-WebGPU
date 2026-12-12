# Cesium-Renderer-WebGPU

An independent, renderer-focused WebGPU port of CesiumJS, based on [CesiumJS 1.148.1](https://github.com/CesiumGS/cesium/releases/tag/1.148.1). This is a full CesiumJS checkout, not a standalone rendering package or an official Cesium release.

The port adds a WebGPU backend and WGSL shaders, with changes to the scene and asset paths that feed them. It includes local examples and tests for terrain and imagery, 3D Tiles, models, billboards, voxels, shadows, post-processing, and picking. Tests exercise selected workloads; they do not establish complete WebGL parity or browser support.

## Build and run

Use Node.js 22 or newer, npm, and a browser with WebGPU enabled. From the repository root:

```sh
npm install
npm run build
npm run start -- --no-embeddings
```

Open http://localhost:8080/ and follow the Sandcastle link. WebGPU requires a secure context (localhost works). Some examples require a network connection or your own Cesium ion credentials. Use `npm run build-release` for the optimized build. The upstream `cesium` package on npm is not this port.

### Compare renderer performance

Build each checkout with `npm run build` and install Playwright Chromium with
`npx playwright install chromium`. From this checkout, run the benchmark on
the same machine and browser for each build.

```sh
node scripts/benchmark-renderers.js /path/to/upstream-webgl /path/to/original-webgpu .
```

Each line of output is JSON for one workload and checkout. The runner starts
a fresh browser process for each workload and opens a new page for each build. The suite
covers dynamic and dense points, billboards, polylines, translucency,
terrain and imagery, 2D and Columbus View, 3D Tiles and compressed point
clouds, animated models, splats, voxels, labels, classification, shadows,
post-processing, MSAA, and picking.

- CPU time and paced frame intervals are sampled without blocking on the GPU
  between frames. Each distribution includes a median, p95, and p99.
- Native GPU timers run separately. WebGL measures the elapsed query around
  rendering. WebGPU reports the span from the first pass start to the last
  pass end, plus the sum of individual pass durations. Passes can overlap.
  An unavailable timer or invalid sample is reported without a replacement
  CPU estimate.
- Cold initialization, first draw submission, fixture readiness, and asset
  requests are recorded from local fixtures. 3D Tiles also report manifest
  initialization, initial visible tile loading, and Cesium's content-byte
  estimate.
- The harness captures JavaScript heap and backing storage, picking latency,
  and API calls for a separate frame. Heap readings and tileset statistics
  describe application memory. Physical VRAM and power are outside the
  browser harness's measurements.

Checkout order rotates across workloads and repetitions. Use `BENCH_ROUNDS=3` for three repetitions.
Set `BENCH_WIDTH` and `BENCH_HEIGHT` for a resolution sweep, or select named
scenarios with `BENCH_WORKLOADS=dense-points,billboards`. The sampling controls
are `BENCH_WARMUP`, `BENCH_SAMPLES`, and `BENCH_GPU_SAMPLES`.
Select `BENCH_WORKLOADS=voxels-multilevel` to measure a three-level ellipsoid
from outside the volume. The fixture waits for descendant tiles to load
before sampling.
Set `BENCH_GPU_BATCH` to record up to eight frames per timer readback on both
renderers. The default is one frame per readback.
Set `BENCH_RAW_TIMINGS=1` to retain chronological CPU and GPU samples in the
JSON at the ordinary benchmark settings.
Set `BENCH_PROFILE_DIR` to save Chromium CPU profiles from a separate warmed
render phase and include WebGPU pass traces and grouped timings in the JSON.
Use the ordinary benchmark run to compare timings across builds.

To measure dynamic geometry changes, use the optional workloads
`alternating-points` (one point alternates size and color changes),
`shuffled-points` (2,048 scattered edits in a 65,536-point collection), and
`changing-polylines` (one width change in a 128-line batch). They are
excluded from the default rotation to preserve historical comparisons.

```powershell
$env:BENCH_BUILD = "release"
$env:BENCH_ROUNDS = "3"
$env:BENCH_WORKLOADS = "moving-points,shuffled-points,alternating-points,billboards,changing-polylines,labels"
node scripts/benchmark-renderers.js C:\path\to\previous-build .
```

Build both checkouts with `npm run build-release` for this comparison. Check
`cpuFrameMs` and `gpuTiming.elapsedMs` alongside `apiCalls.writeBuffer`,
`writeBufferBytes`, `createBuffer`, and `createBindGroup`. Batching can copy
unchanged bytes to reduce queue calls. The byte counter covers queue writes
and excludes buffers mapped at creation.

### Verify rendering outcomes

Build the port and matching upstream CesiumJS checkout with `npm run build-release`.
Set `CESIUM_WEBGL_BUILD` to the upstream `Build/Cesium` directory to compare
terrain, imagery, shadowed 3D Tiles, and both voxel camera projections. The
multilevel voxel check also compares child-cell metadata and checks that
picking the background misses. The comparison records both screenshots.
The Sandcastle smoke tests use local assets.

```sh
SANDCASTLE_NO_EMBEDDINGS=1 SANDCASTLE_ORIGIN=http://localhost:8080 npm run build-sandcastle
CESIUM_REQUIRE_WEBGPU=1 CESIUM_WEBGL_BUILD=/path/to/upstream/Build/Cesium \
  npm run test-e2e-release-all -- --project=webkit \
  webgpu.spec.js renderer-parity.spec.js voxel-cameras.spec.js sandcastle-release.spec.js \
  sandcastle-interactions.spec.js
```

To run the packaged rendering specs in headless Chrome, use
`npm run test-release -- --include WebGL --browsers ChromeHeadlessWebGPU --failTaskOnError`.
The category name comes from the upstream Cesium specs.

On Windows, the Chromium tests can also run in PowerShell. Build Sandcastle
and set `CESIUM_WEBGL_BUILD` to the matching upstream release first.

```powershell
$env:CESIUM_REQUIRE_WEBGPU = "1"
$env:CESIUM_SOFTWARE_GPU = "0"
npm run test-e2e-release -- webgpu.spec.js renderer-parity.spec.js voxel-cameras.spec.js sandcastle-release.spec.js sandcastle-interactions.spec.js
```

To audit every local Sandcastle example, start `npm run start -- --production`
after building Sandcastle and run the following commands. The audit writes one
JSON record per example with its initial render status, browser errors, GPU
submissions, and failed network requests. Pass example IDs as arguments to
repeat specific cases.

```sh
node scripts/audit-sandcastle.js
SANDCASTLE_BROWSER=webkit node scripts/audit-sandcastle.js
```

Set `SANDCASTLE_AUDIT_INTERACTIONS=1` to exercise example menus, toggles,
sliders, and camera input after startup. Each record lists the controls used.
The browser outcome tests verify voxel picking after shape changes,
camera events during zoom, and scene mode switches in
`sandcastle-interactions.spec.js`.

## License and attribution

Based on [CesiumJS](https://github.com/CesiumGS/cesium). See [LICENSE.md](LICENSE.md) for Apache 2.0 terms and third-party notices.
