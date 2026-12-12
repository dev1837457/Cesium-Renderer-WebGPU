/* global document */

const data = "../Data";
const tilesData = `${data}/Cesium3DTiles`;
const modelsData = `${data}/Models/glTF-2.0`;

const noUpdate = () => {};

function cameraOverGlobe(C, scene) {
  scene.camera.setView({
    destination: C.Cartesian3.fromDegrees(0, 0, 250000),
    orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
  });
}

function addGlobe(C, scene, layers = 1) {
  const globe = new C.Globe(C.Ellipsoid.WGS84);
  globe.showGroundAtmosphere = false;
  scene.globe = globe;
  for (let i = 0; i < layers; i++) {
    const layer = globe.imageryLayers.addImageryProvider(
      new C.GridImageryProvider({
        color: i === 0 ? C.Color.GREEN : C.Color.BLUE,
        cells: 8 + i,
      }),
    );
    layer.alpha = i === 0 ? 1 : 0.25;
  }
  cameraOverGlobe(C, scene);
  return {
    ready: () =>
      globe.tilesLoaded &&
      scene.frameState.commandList.some(
        (command) => command.uniformMap?.u_dayTextures?.().length >= layers,
      ),
  };
}

function gridPosition(C, n, columns, spacing, height = 0) {
  return C.Cartesian3.fromDegrees(
    ((n % columns) - columns / 2) * spacing,
    (Math.floor(n / columns) - columns / 2) * spacing,
    height,
  );
}

function points(C, scene, collections, count, blendOption, shuffle = false) {
  cameraOverGlobe(C, scene);
  const moving = [];
  const columns = Math.ceil(Math.sqrt(collections * count));
  for (let i = 0; i < collections; i++) {
    const collection = scene.primitives.add(
      new C.PointPrimitiveCollection({ blendOption }),
    );
    for (let j = 0; j < count; j++) {
      const point = collection.add({
        position: gridPosition(C, i * count + j, columns, 1.8 / columns),
        color: C.Color.CYAN.withAlpha(
          blendOption === C.BlendOption.TRANSLUCENT ? 0.45 : 1,
        ),
        pixelSize: blendOption === C.BlendOption.TRANSLUCENT ? 12 : 3,
      });
      if (j % 32 === 0) {
        moving.push(point);
      }
    }
  }
  if (shuffle) {
    // Visit each of the 2048 edits once, in a reproducible non-spatial order.
    const ordered = moving.slice();
    for (let i = 0; i < moving.length; i++) {
      moving[i] = ordered[(i * 997) % moving.length];
    }
  }
  return {
    update(i) {
      for (const point of moving) {
        point.pixelSize = 3 + (i % 2);
      }
    },
  };
}

function traceTileStreaming(scene, tilesets) {
  const frames = [];
  let active;
  function observe(object, name, label) {
    const method = object?.[name];
    if (method === undefined) {
      return;
    }
    object[name] = function (...args) {
      if (active === undefined) {
        return method.apply(this, args);
      }
      const start = performance.now();
      try {
        return method.apply(this, args);
      } finally {
        const phase = (active.phases[label] ??= { ms: 0, calls: 0 });
        phase.ms += performance.now() - start;
        phase.calls++;
      }
    };
  }

  function onLoad() {
    if (active !== undefined) {
      active.loaded++;
    }
  }

  function onUnload() {
    if (active !== undefined) {
      active.unloaded++;
    }
  }

  const { device, _gl: gl } = scene.context;
  observe(scene.camera, "viewBoundingSphere", "camera");
  for (const tileset of tilesets) {
    observe(tileset, "prePassesUpdate", "processing");
    observe(tileset, "updateForPass", "traversalAndCommands");
    observe(tileset, "postPassesUpdate", "evictionAndCleanup");
    tileset.tileLoad.addEventListener(onLoad);
    tileset.tileUnload.addEventListener(onUnload);
  }
  observe(scene.context, "draw", "drawEncoding");
  observe(device, "createShaderModule", "shaderModule");
  observe(device, "createRenderPipeline", "pipeline");
  observe(device, "createRenderPipelineAsync", "pipelineAsync");
  observe(device, "createBindGroup", "bindGroup");
  observe(device?.queue, "writeBuffer", "bufferUpload");
  observe(device?.queue, "writeTexture", "textureUpload");
  observe(device?.queue, "submit", "submit");
  observe(gl, "compileShader", "shaderModule");
  observe(gl, "linkProgram", "pipeline");
  observe(gl, "bufferData", "bufferUpload");
  observe(gl, "bufferSubData", "bufferUpload");
  observe(gl, "texImage2D", "textureUpload");

  return {
    frames,
    beginFrameTrace(frame) {
      active = { frame, loaded: 0, unloaded: 0, phases: {} };
      return active;
    },
    endFrameTrace(trace, cpuMs, commands) {
      frames.push({ ...trace, cpuMs, commands });
      active = undefined;
    },
  };
}

function tileMemory(tilesets) {
  const memory = {
    tilesetContentBytes: 0,
    tileGeometryBytes: 0,
    tileTextureBytes: 0,
    tileMetadataBytes: 0,
  };
  for (const tileset of tilesets) {
    const stats = tileset._statistics;
    memory.tilesetContentBytes += tileset.totalMemoryUsageInBytes;
    memory.tileGeometryBytes += stats.geometryByteLength;
    memory.tileTextureBytes += stats.texturesByteLength;
    memory.tileMetadataBytes += stats.batchTableByteLength;
  }
  return memory;
}

async function tiles(C, scene, path, displayGlobe) {
  if (displayGlobe) {
    addGlobe(C, scene);
  }
  const manifestStart = performance.now();
  const tileset = await C.Cesium3DTileset.fromUrl(
    `${tilesData}/${path}/tileset.json`,
    { cullRequestsWhileMoving: false },
  );
  const manifestMs = performance.now() - manifestStart;
  scene.primitives.add(tileset);
  if (path.startsWith("GaussianSplats/")) {
    const { center, radius } = tileset.boundingSphere;
    scene.camera.lookAt(
      center,
      new C.HeadingPitchRange(0, -Math.PI / 2, radius),
    );
  } else {
    scene.camera.viewBoundingSphere(tileset.boundingSphere);
  }
  const contentStart = performance.now();
  let initialTilesLoadedMs;
  tileset.initialTilesLoaded.addEventListener(() => {
    initialTilesLoadedMs = performance.now() - contentStart;
  });
  return {
    ready: () =>
      tileset.tilesLoaded &&
      ((tileset._statistics?.numberOfCommands ?? 0) > 0 ||
        scene.frameState.commandList.some(
          (command) => command.pass === C.Pass.GAUSSIAN_SPLATS,
        )),
    assets: () => ({
      manifestMs,
      initialTilesLoadedMs,
      ...tileMemory([tileset]),
      selectedTiles: tileset._statistics?.selected,
    }),
  };
}

async function voxels(C, scene, orthographic) {
  const provider = await C.Cesium3DTilesVoxelProvider.fromUrl(
    `${tilesData}/Voxel/VoxelEllipsoid3DTiles/tileset.json`,
  );
  const primitive = scene.primitives.add(new C.VoxelPrimitive({ provider }));
  const camera = scene.camera;
  camera.position = new C.Cartesian3(-10, -10, -10);
  camera.direction = C.Cartesian3.normalize(
    new C.Cartesian3(1, 1, 1),
    new C.Cartesian3(),
  );
  camera.up = C.Cartesian3.normalize(
    new C.Cartesian3(-1, -1, 2),
    new C.Cartesian3(),
  );
  if (orthographic) {
    camera.switchToOrthographicFrustum();
    // Frame the shell at its rendered distance. The camera is close to
    // Earth's center, so its position is much closer than the voxel surface.
    camera.frustum.width =
      2.0 * C.Ellipsoid.WGS84.maximumRadius * Math.tan(Math.PI / 6);
  }
  return {
    ready: () => primitive.ready && scene.frameState.commandList.length > 0,
  };
}

function multilevelVoxels(
  C,
  scene,
  { opacity = 0.32, fullShell = false } = {},
) {
  const availableLevels = fullShell ? 1 : 3;
  const size = 8;
  const sampleCount = size ** 3;
  let deepestRequested = 0;
  let settled = false;
  const provider = {
    shape: C.VoxelShapeType.ELLIPSOID,
    shapeTransform: C.Matrix4.fromScale(C.Ellipsoid.WGS84.radii),
    minBounds: new C.Cartesian3(
      fullShell ? -Math.PI : -0.36,
      fullShell ? -Math.PI / 2 : -0.28,
      100000,
    ),
    maxBounds: new C.Cartesian3(
      fullShell ? Math.PI : 0.36,
      fullShell ? Math.PI / 2 : 0.28,
      600000,
    ),
    dimensions: new C.Cartesian3(size, size, size),
    names: ["color", "level"],
    types: [C.MetadataType.VEC4, C.MetadataType.SCALAR],
    componentTypes: [
      C.MetadataComponentType.FLOAT32,
      C.MetadataComponentType.FLOAT32,
    ],
    availableLevels,
    async requestData({ tileLevel, tileX, tileY, tileZ }) {
      deepestRequested = Math.max(deepestRequested, tileLevel);
      const colors = new Float32Array(sampleCount * 4);
      const levels = new Float32Array(sampleCount).fill(tileLevel);
      const resolution = size * 2 ** tileLevel;
      for (let z = 0, offset = 0; z < size; z++) {
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++, offset += 4) {
            const u = (tileX * size + x + 0.5) / resolution;
            const v = (tileY * size + y + 0.5) / resolution;
            const w = (tileZ * size + z + 0.5) / resolution;
            colors[offset] = 0.2 + 0.75 * u;
            colors[offset + 1] = 0.15 + 0.75 * v;
            colors[offset + 2] = 0.3 + 0.6 * w;
            colors[offset + 3] = opacity;
          }
        }
      }
      return C.VoxelContent.fromMetadataArray([colors, levels]);
    },
  };
  const customShader = new C.CustomShader({
    fragmentShaderText:
      typeof C.Scene.create === "function"
        ? `fn fragmentMain(input: FragmentInput, material: ptr<function, ModelMaterial>) {
            (*material).diffuse = input.metadata.color.rgb;
            (*material).alpha = input.metadata.color.a;
          }`
        : `void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
            material.diffuse = fsInput.metadata.color.rgb;
            material.alpha = fsInput.metadata.color.a;
          }`,
  });
  const primitive = scene.primitives.add(
    new C.VoxelPrimitive({ provider, customShader, calculateStatistics: true }),
  );
  primitive.screenSpaceError = 2.0;
  primitive.loadProgress.addEventListener((pending, processing) => {
    settled = pending === 0 && processing === 0;
  });

  const destination = C.Cartesian3.fromDegrees(-13, 13, 6000000);
  const target = C.Cartesian3.fromDegrees(2.3, 3.2, 350000);
  const scratch = new C.Cartesian3();
  scene.camera.setView({
    destination,
    orientation: {
      direction: C.Cartesian3.normalize(
        C.Cartesian3.subtract(target, destination, scratch),
        scratch,
      ),
      up: C.Cartesian3.UNIT_Z,
    },
  });
  return {
    ready: () =>
      primitive.ready &&
      deepestRequested === availableLevels - 1 &&
      (fullShell
        ? primitive.statistics.numberOfTilesWithContentReady === 1
        : settled && primitive.statistics.numberOfTilesWithContentReady > 9) &&
      scene.frameState.commandList.length > 0,
    assets: () => ({
      deepestRequested,
      residentTiles: primitive.statistics.numberOfTilesWithContentReady,
    }),
    async pickSamples() {
      const { clientWidth, clientHeight } = scene.canvas;
      const foreground = [];
      // Sample cell interiors. The center ray is near a latitude boundary.
      for (const [x, y] of [
        [0.47, 0.47],
        [0.55, 0.54],
      ]) {
        const cell = await scene.pickVoxel(
          new C.Cartesian2(clientWidth * x, clientHeight * y),
          1,
          1,
        );
        foreground.push({
          level: cell?.getProperty("level")?.[0],
          color: Array.from(cell?.getProperty("color") ?? []),
        });
      }
      const background = await scene.pickVoxel(new C.Cartesian2(1, 1), 1, 1);
      return {
        foreground,
        backgroundMiss: background === undefined,
      };
    },
  };
}

// Leave the rotating set of workloads stable for historical comparisons.
export const optionalWorkloads = [
  "single-tile-orientation",
  "rotating-splats",
  "culled-points",
  "alternating-points",
  "shuffled-points",
  "changing-polylines",
  "streaming-tiles",
  "voxels-orthographic",
  "voxels-multilevel",
];

export const workloads = {
  "culled-points"(C, scene, options) {
    cameraOverGlobe(C, scene);
    const points = scene.primitives.add(
      new C.PointPrimitiveCollection({
        blendOption: C.BlendOption.OPAQUE,
        gpuCulling: options?.gpuCulling,
      }),
    );
    for (let i = 0; i < 65536; i++) {
      points.add({ position: gridPosition(C, i, 256, 0.1), pixelSize: 3 });
    }
    return {};
  },
  "moving-points"(C, scene) {
    return points(C, scene, 320, 32, C.BlendOption.OPAQUE);
  },
  "alternating-points"(C, scene) {
    cameraOverGlobe(C, scene);
    const collection = scene.primitives.add(
      new C.PointPrimitiveCollection({ blendOption: C.BlendOption.OPAQUE }),
    );
    for (let i = 0; i < 16384; i++) {
      collection.add({
        position: gridPosition(C, i, 128, 1.8 / 128),
        pixelSize: 3,
      });
    }
    const point = collection.get(8192);
    return {
      update(i) {
        if (i % 2 === 0) {
          point.pixelSize = i % 4 === 0 ? 5 : 3;
        } else {
          point.color = i % 4 === 1 ? C.Color.CYAN : C.Color.WHITE;
        }
      },
    };
  },
  "shuffled-points"(C, scene) {
    return points(C, scene, 1, 65_536, C.BlendOption.OPAQUE, true);
  },
  "dense-points"(C, scene) {
    points(C, scene, 1, 65_536, C.BlendOption.OPAQUE);
    return {};
  },
  translucency(C, scene) {
    points(C, scene, 32, 512, C.BlendOption.TRANSLUCENT);
    return {};
  },
  billboards(C, scene) {
    cameraOverGlobe(C, scene);
    const image = document.createElement("canvas");
    image.width = image.height = 16;
    const ctx = image.getContext("2d");
    ctx.fillStyle = "#ff8833";
    ctx.fillRect(0, 0, 16, 16);
    const collection = scene.primitives.add(
      new C.BillboardCollection({ blendOption: C.BlendOption.OPAQUE }),
    );
    const moving = [];
    for (let i = 0; i < 4096; i++) {
      const billboard = collection.add({
        image,
        position: gridPosition(C, i, 64, 0.026),
        scale: 0.55,
      });
      if (i % 16 === 0) {
        moving.push(billboard);
      }
    }
    return {
      ready: () => collection.ready,
      update(i) {
        for (const billboard of moving) {
          billboard.scale = 0.55 + (i % 2) * 0.1;
        }
      },
    };
  },
  labels(C, scene) {
    cameraOverGlobe(C, scene);
    const collection = scene.primitives.add(new C.LabelCollection());
    for (let i = 0; i < 512; i++) {
      collection.add({
        position: gridPosition(C, i, 24, 0.07),
        text: `Station ${i}`,
        font: "14px sans-serif",
        fillColor: C.Color.WHITE,
        outlineColor: C.Color.BLACK,
        outlineWidth: 2,
        style: C.LabelStyle.FILL_AND_OUTLINE,
      });
    }
    return { ready: () => collection.ready };
  },
  "changing-polylines"(C, scene) {
    const { collection } = workloads.polylines(C, scene);
    return {
      update(i) {
        collection.get(64).width = 2 + (i % 2);
      },
    };
  },
  polylines(C, scene) {
    cameraOverGlobe(C, scene);
    const collection = scene.primitives.add(new C.PolylineCollection());
    for (let row = 0; row < 128; row++) {
      const positions = [];
      for (let col = 0; col < 96; col++) {
        positions.push(
          C.Cartesian3.fromDegrees(
            -0.9 + col * 0.019,
            (row - 64) * 0.014 + 0.028 * Math.sin(col * 0.2),
          ),
        );
      }
      collection.add({ positions, width: 2 });
    }
    return { collection };
  },
  "globe-imagery"(C, scene) {
    return addGlobe(C, scene);
  },
  async "single-tile-orientation"(C, scene) {
    const globe = new C.Globe(C.Ellipsoid.WGS84);
    globe.showGroundAtmosphere = false;
    scene.globe = globe;
    // An asymmetric decoded bitmap reveals a double Y flip that symmetric
    // canvas grids and solid-color terrain tiles cannot detect.
    const provider = await C.SingleTileImageryProvider.fromUrl(
      `${data}/Images/BlueOverRed.png`,
      {
        rectangle: C.Rectangle.fromDegrees(-1, -1, 1, 1),
      },
    );
    globe.imageryLayers.addImageryProvider(provider);
    cameraOverGlobe(C, scene);
    return { ready: () => globe.tilesLoaded, move: noUpdate };
  },
  "terrain-imagery"(C, scene) {
    const result = addGlobe(C, scene, 3);
    scene.terrainProvider = new C.CustomHeightmapTerrainProvider({
      width: 32,
      height: 32,
      callback: (x, y) => {
        const heights = new Float32Array(1024);
        for (let i = 0; i < heights.length; i++) {
          heights[i] =
            750 +
            500 *
              Math.sin(((i % 32) + x * 31) * 0.12) *
              Math.cos((Math.floor(i / 32) + y * 31) * 0.12);
        }
        return heights;
      },
    });
    return result;
  },
  async "terrain-quantized"(C, scene) {
    const result = addGlobe(C, scene);
    const start = performance.now();
    scene.terrainProvider = await C.CesiumTerrainProvider.fromUrl(
      `${data}/CesiumTerrainTileJson/QuantizedMesh/`,
    );
    const terrainManifestMs = performance.now() - start;
    return { ...result, assets: () => ({ terrainManifestMs }) };
  },
  "globe-2d"(C, scene) {
    addGlobe(C, scene);
    scene.morphTo2D(0);
    scene.camera.setView({
      destination: C.Cartesian3.fromDegrees(0, 0, 5000000),
    });
    return { ready: () => scene.globe.tilesLoaded, move: noUpdate };
  },
  "globe-columbus"(C, scene) {
    addGlobe(C, scene);
    scene.morphToColumbusView(0);
    scene.camera.setView({
      destination: C.Cartesian3.fromDegrees(0, 0, 1500000),
    });
    return { ready: () => scene.globe.tilesLoaded };
  },
  "textured-tiles"(C, scene) {
    return tiles(C, scene, "Batched/BatchedTextured", true);
  },
  "nested-tiles"(C, scene) {
    return tiles(C, scene, "Tilesets/TilesetOfTilesets", true);
  },
  "instanced-tiles"(C, scene) {
    return tiles(C, scene, "Instanced/InstancedTextured", true);
  },
  async "tiled-city"(C, scene) {
    addGlobe(C, scene);
    const url = `${tilesData}/Batched/BatchedTextured/tileset.json`;
    const start = performance.now();
    const tilesets = await Promise.all(
      Array.from({ length: 16 }, () =>
        C.Cesium3DTileset.fromUrl(url, { cullRequestsWhileMoving: false }),
      ),
    );
    const manifestsMs = performance.now() - start;
    const { center: firstCenter, radius } = tilesets[0].boundingSphere;
    const center = C.Cartesian3.clone(firstCenter);
    const frame = C.FixedFrameTransforms.eastNorthUpToFixedFrame(center);
    const offset = new C.Cartesian3();
    for (const [i, tileset] of tilesets.entries()) {
      offset.x = ((i % 4) - 1.5) * radius * 2.25;
      offset.y = (Math.floor(i / 4) - 1.5) * radius * 2.25;
      offset.z = 0;
      C.Matrix4.multiplyByPointAsVector(frame, offset, offset);
      tileset.modelMatrix = C.Matrix4.fromTranslation(offset);
      scene.primitives.add(tileset);
    }
    scene.camera.viewBoundingSphere(new C.BoundingSphere(center, radius * 7));
    return {
      ready: () =>
        scene.globe.tilesLoaded &&
        tilesets.every(
          (tileset) =>
            tileset.tilesLoaded && tileset._statistics.numberOfCommands > 0,
        ),
      assets: () => ({
        manifestsMs,
        visibleTilesets: tilesets.filter(
          (tileset) => tileset._statistics.numberOfCommands > 0,
        ).length,
        ...tileMemory(tilesets),
      }),
    };
  },
  async "streaming-tiles"(C, scene, { profile } = {}) {
    const paths = [
      "Batched/BatchedTextured",
      "Instanced/InstancedTextured",
      "Batched/BatchedWGS84",
      "Batched/BatchedWithBatchTable",
    ];
    const manifests = await Promise.all(
      paths.map((path) =>
        C.Cesium3DTileset.fromUrl(`${tilesData}/${path}/tileset.json`, {
          cacheBytes: 0,
          cullRequestsWhileMoving: false,
        }),
      ),
    );
    const origin = C.Cartesian3.clone(manifests[0].boundingSphere.center);
    const frame = C.FixedFrameTransforms.eastNorthUpToFixedFrame(origin);
    const radius = Math.max(
      ...manifests.map((tileset) => tileset.boundingSphere.radius),
    );
    const centers = [];
    let loads = 0;
    let unloads = 0;
    const tileLoaded = () => loads++;
    const tileUnloaded = () => unloads++;
    let peakContentBytes = 0;
    for (const [index, tileset] of manifests.entries()) {
      const local = new C.Cartesian3(radius * 100 * index, 0, 0);
      const center = C.Matrix4.multiplyByPoint(
        frame,
        local,
        new C.Cartesian3(),
      );
      centers.push(center);
      tileset.modelMatrix = C.Matrix4.fromTranslation(
        C.Cartesian3.subtract(
          center,
          tileset.boundingSphere.center,
          new C.Cartesian3(),
        ),
      );
      tileset.tileLoad.addEventListener(tileLoaded);
      tileset.tileUnload.addEventListener(tileUnloaded);
      scene.primitives.add(tileset);
    }
    const offset = new C.HeadingPitchRange(0, -Math.PI / 2, radius * 4);
    const trace = profile ? traceTileStreaming(scene, manifests) : undefined;
    let current = 0;
    scene.camera.viewBoundingSphere(
      new C.BoundingSphere(centers[0], radius),
      offset,
    );
    return {
      beginFrameTrace: trace?.beginFrameTrace,
      endFrameTrace: trace?.endFrameTrace,
      ready: () => manifests[0].tilesLoaded && loads > 0,
      move(frame) {
        const next = Math.floor(frame / 12) % centers.length;
        if (current !== next) {
          current = next;
          scene.camera.viewBoundingSphere(
            new C.BoundingSphere(centers[next], radius),
            offset,
          );
        }
        peakContentBytes = Math.max(
          peakContentBytes,
          manifests.reduce(
            (bytes, tileset) => bytes + tileset.totalMemoryUsageInBytes,
            0,
          ),
        );
      },
      streamMetrics() {
        return {
          loads,
          unloads,
          peakContentBytes,
          ...tileMemory(manifests),
          frames: trace?.frames,
        };
      },
    };
  },
  async "shadowed-tiles"(C, scene) {
    scene.shadowMap.enabled = true;
    return tiles(C, scene, "Batched/BatchedTextured", true);
  },
  classification(C, scene) {
    const result = addGlobe(C, scene);
    const geometryInstances = [];
    for (let i = 0; i < 64; i++) {
      const lon = ((i % 8) - 4) * 0.15;
      const lat = (Math.floor(i / 8) - 4) * 0.15;
      geometryInstances.push(
        new C.GeometryInstance({
          geometry: new C.RectangleGeometry({
            rectangle: C.Rectangle.fromDegrees(
              lon,
              lat,
              lon + 0.08,
              lat + 0.08,
            ),
            vertexFormat: C.PerInstanceColorAppearance.FLAT_VERTEX_FORMAT,
          }),
          attributes: {
            color: C.ColorGeometryInstanceAttribute.fromColor(C.Color.GOLD),
          },
        }),
      );
    }
    const primitive = scene.primitives.add(
      new C.GroundPrimitive({
        geometryInstances,
        classificationType: C.ClassificationType.TERRAIN,
      }),
    );
    return { ready: () => result.ready() && primitive.ready };
  },
  "point-cloud"(C, scene) {
    return tiles(C, scene, "PointCloud/PointCloudDraco", false);
  },
  async "rotating-splats"(C, scene) {
    const fixture = await tiles(C, scene, "GaussianSplats/sh_unit_cube", false);
    // The usual 0.001 rad camera jitter is below the steady sort threshold.
    // Swing by more than half a degree without drifting away from the model.
    fixture.move = (frame) =>
      scene.camera.lookRight(frame % 2 === 0 ? 0.016 : -0.016);
    return fixture;
  },
  "gaussian-splats"(C, scene) {
    return tiles(C, scene, "GaussianSplats/sh_unit_cube", false);
  },
  voxels(C, scene) {
    return voxels(C, scene, false);
  },
  "voxels-orthographic"(C, scene) {
    return voxels(C, scene, true);
  },
  "voxels-multilevel": multilevelVoxels,
  async "animated-model"(C, scene) {
    const start = performance.now();
    const model = scene.primitives.add(
      await C.Model.fromGltfAsync({
        url: `${modelsData}/AnimatedMorphCube/glTF/AnimatedMorphCube.gltf`,
      }),
    );
    const modelLoadMs = performance.now() - start;
    scene.camera.position = new C.Cartesian3(0, 0, 8);
    scene.camera.direction = new C.Cartesian3(0, 0, -1);
    scene.camera.up = new C.Cartesian3(0, 1, 0);
    let modelReadyMs;
    const readyStart = performance.now();
    model.readyEvent.addEventListener(() => {
      modelReadyMs = performance.now() - readyStart;
      model.activeAnimations.addAll({
        loop: C.ModelAnimationLoop.REPEAT,
      });
    });
    return {
      ready: () => model.ready,
      assets: () => ({ modelLoadMs, modelReadyMs }),
    };
  },
  "postprocess-msaa"(C, scene) {
    scene.msaaSamples = 4;
    const result = addGlobe(C, scene, 2);
    scene.postProcessStages.fxaa.enabled = true;
    scene.postProcessStages.add(
      C.PostProcessStageLibrary.createBlackAndWhiteStage(),
    );
    return result;
  },
  picking(C, scene) {
    cameraOverGlobe(C, scene);
    const collection = scene.primitives.add(
      new C.PointPrimitiveCollection({ blendOption: C.BlendOption.OPAQUE }),
    );
    const center = new C.Cartesian2(
      scene.canvas.width / 2,
      scene.canvas.height / 2,
    );
    const id = "center-point";
    collection.add({
      id,
      position: C.Cartesian3.fromDegrees(0, 0),
      pixelSize: 28,
      color: C.Color.AQUA,
    });
    return {
      move: noUpdate,
      async interaction() {
        const hit = await scene.pick(center);
        if (hit?.id !== id) {
          throw new Error("Picking missed the center point.");
        }
      },
      async depthInteraction() {
        if ((await scene.pickPosition(center)) === undefined) {
          throw new Error("Position picking missed the center point.");
        }
      },
    };
  },
};
