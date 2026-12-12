# Cesium-Renderer-WebGPU

An independent, renderer-focused WebGPU port of CesiumJS, based on [CesiumJS 1.148.1](https://github.com/CesiumGS/cesium/releases/tag/1.148.1). This is a full CesiumJS checkout, not a standalone rendering package or an official Cesium release.

The port adds a WebGPU backend and WGSL shaders, with changes to the scene and asset paths that feed them. It includes local examples and tests for terrain and imagery, 3D Tiles, models, billboards, voxels, shadows, post-processing, and picking. Tests exercise selected workloads; they do not establish complete WebGL parity or browser support.

## Build and run

Use Node.js 22.17 or newer, npm 11.16 or newer, and a browser with WebGPU enabled. From the repository root:

```sh
npm install
npm run build
npm run start -- --no-embeddings
```

Open http://localhost:8080/ and follow the Sandcastle link. WebGPU requires a secure context (localhost works). Some examples require a network connection or your own Cesium ion credentials. Use `npm run build-release` for the optimized build. The upstream `cesium` package on npm is not this port.

### Try the renderer in an application

Run `npm run check-webgpu-upstream` to compare this checkout's version with
the latest stable CesiumJS GitHub tag. When updating the port, use the same
upstream release for image comparisons and the application's WebGL fallback.

Run `npm run pack-webgpu` to build a private, locally installable archive in
`Build/WebGPU`. Its version includes the CesiumJS version and a digest of the
bundled files. The archive includes WebGPU declarations for TypeScript 5.
TypeScript 6 uses its DOM declarations. Install the resulting file with `npm install /path/to/file.tgz`.
Copy the `Assets`, `ThirdParty`, `Widgets` and `Workers` directories from
`node_modules/@dev1837457/cesium-renderer-webgpu/Build/Cesium` to a static
directory served by the application. Keep the license and third-party notices.
Load the matching Widgets CSS for the viewer.

```js
globalThis.CESIUM_BASE_URL = "/static/cesium-webgpu/";
const Cesium = await import("@dev1837457/cesium-renderer-webgpu");
const viewer = await Cesium.Viewer.create("cesiumContainer", {
  baseLayer: false,
  baseLayerPicker: false,
});
const picked = await viewer.scene.pick(new Cesium.Cartesian2(100, 100));
```

Create all scene objects from the selected module. If you ship an upstream
WebGL fallback, choose the backend during startup and keep each build's
assets separate. Check custom shaders and post-processing for WGSL support.
GPU readbacks are asynchronous. Discard late pick results after a newer
request or a viewer change. On device loss, rebuild the viewer with a fresh
device and restore camera, clock, layers and selection from application state.
The loss raises both `scene.deviceLost` and `scene.renderError`. Use a single
recovery handler to avoid duplicate rebuilds.

### Experimental compute paths

All three options default to false. Measure on the target device before enabling
them. Lower upload volume can come with higher GPU frame times.

- `contextOptions.gpuSparseUpdates` enables a compute scatter for large,
  sparse vertex edits. Small or dense changes still use direct writes.
- `new Cesium.PointPrimitiveCollection({ gpuCulling: true, blendOption:
  Cesium.BlendOption.OPAQUE })` allows ordered GPU compaction and indirect
  drawing for at least 1,024 points in a single supported 3D stream. Distance
  options, nonidentity transforms and incompatible layouts use direct draws.
- `contextOptions.gpuSplatSort` allows GPU depth sorting of committed Gaussian
  splat snapshots up to 1,048,576 splats within device limits. Initial snapshots
  and unsupported inputs still use the worker.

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

For regression checks, capture stdout from a two-checkout benchmark into a
UTF-8 JSONL file. Use at least three paired rounds with identical settings.

```sh
BENCH_BUILD=release BENCH_ROUNDS=3 node scripts/benchmark-renderers.js /path/to/previous . > results.jsonl
node scripts/compare-webgpu.js results.jsonl /path/to/previous .
node --test scripts/compare-webgpu.test.js
```

The comparator checks CPU and GPU timings, picks, uploads, resource creation
and retained heap where measured. It exits unsuccessfully on incomplete pairs,
mismatched environments or regressions beyond the tolerances in the script.
Compare matching hardware and browser versions separately on each platform.
Keep native GPU results separate from software-rendered tests.

To explore the compute paths, use `BENCH_WORKLOADS=shuffled-points,culled-points,rotating-splats`
and repeat with `BENCH_GPU_SPARSE=1`, `BENCH_GPU_CULLING=1` or
`BENCH_GPU_SPLATS=1`. These change the options recorded in the results,
so inspect the distributions directly when toggling features. For splats,
check `computeActivity` over twelve frames and compare GPU p95. The usual
`gaussian-splats` camera jitter stays below the steady sort threshold.

### Verify rendering outcomes

Build the port and matching upstream CesiumJS checkout with `npm run build-release`.
Set `CESIUM_WEBGL_BUILD` to the upstream `Build/Cesium` directory to compare
terrain, single-tile orientation, imagery, shadowed 3D Tiles, and both voxel camera projections. The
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
