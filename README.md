# CesiumJS

[![Build Status](https://github.com/CesiumGS/cesium/actions/workflows/dev.yml/badge.svg)](https://github.com/CesiumGS/cesium/actions/workflows/dev.yml)
[![npm](https://img.shields.io/npm/v/cesium)](https://www.npmjs.com/package/cesium)
[![Docs](https://img.shields.io/badge/docs-online-orange.svg)](https://cesium.com/learn/)

![Cesium](https://github.com/CesiumGS/cesium/wiki/logos/Cesium_Logo_Color.jpg)

CesiumJS is a JavaScript library for creating 3D globes and 2D maps in a web browser without a plugin. This checkout uses WebGPU for hardware-accelerated graphics and is tuned for dynamic-data visualization.

Built on open formats, CesiumJS is designed for robust interoperability and scaling for massive datasets.

---

[**Examples**](https://sandcastle.cesium.com/) :earth_asia: [**Docs**](https://cesium.com/learn/cesiumjs-learn/) :earth_americas: [**Website**](https://cesium.com/cesiumjs) :earth_africa: [**Forum**](https://community.cesium.com/) :earth_asia: [**User Stories**](https://cesium.com/user-stories/)

---

## :rocket: Get started

Run `npm run build` in this checkout to build the WebGPU renderer. Serve the application over HTTPS or localhost and open it in a browser with WebGPU enabled.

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

### npm & yarn

For an application using a module bundler, install this built checkout as a local dependency.

```sh
npm install /path/to/cesium
```

Then, import CesiumJS in your app code. Import individual modules to benefit from tree shaking optimizations through most build tools:

```js
import { Viewer } from "cesium";
import "cesium/Build/CesiumUnminified/Widgets/widgets.css";

const viewer = await Viewer.create("cesiumContainer");
```

In addition to the `cesium` package, CesiumJS is also [distributed as scoped npm packages for better dependency management](https://cesium.com/blog/2022/12/07/modular-structure-in-cesiumjs/):

- [`@cesium/engine`](./packages/engine/README.md) - CesiumJS's core, rendering, and data APIs
- [`@cesium/widgets`](./packages/widgets/README.md) - A widgets library for use with CesiumJS

### What next?

See our [Quickstart Guide](https://cesium.com/learn/cesiumjs-learn/cesiumjs-quickstart/) for more information on getting a CesiumJS app up and running.

Instructions for serving local data are in the CesiumJS
[Offline Guide](./Documentation/OfflineGuide/README.md).

Interested in contributing? See [CONTRIBUTING.md](CONTRIBUTING.md). :heart:

## :green_book: License

[Apache 2.0](http://www.apache.org/licenses/LICENSE-2.0.html). CesiumJS is free for both commercial and non-commercial use.

## :earth_americas: Where does the Global 3D Content come from?

The Cesium platform follows an [open-core business model](https://cesium.com/why-cesium/open-ecosystem/cesium-business-model/) with open source runtime engines such as CesiumJS and optional commercial subscription to Cesium ion.

CesiumJS can stream [3D content such as terrain, imagery, and 3D Tiles from the commercial Cesium ion platform](https://cesium.com/platform/cesium-ion/content/) alongside open standards from other offline or online services. We provide Cesium ion as the quickest option for all users to get up and running, but you are free to use any combination of content sources with CesiumJS that you please.

Bring your own data for tiling, hosting, and streaming from Cesium ion. [Using Cesium ion](https://cesium.com/ion/signup/) helps support CesiumJS development.

## :white_check_mark: Features

- Stream in 3D Tiles and other standard formats from Cesium ion or another source
- Visualize and analyze on a high-precision WGS84 globe
- Share with users on desktop or mobile

See more in the [CesiumJS Features Checklist](https://github.com/CesiumGS/cesium/wiki/CesiumJS-Features-Checklist).
