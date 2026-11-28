import {
  Cartesian3,
  HeadingPitchRange,
  FixedFrameTransforms as Transforms,
  defined,
} from "@cesium/core";
import { EdgeDisplayMode, Model, Pass } from "../../../index.js";
import createScene from "../../../../../Specs/createScene.js";
import pollToPromise from "../../../../../Specs/pollToPromise.js";
import {
  readWebGPUPixels,
  readWebGPUScenePixels,
  renderWebGPUFrame,
  withWebGPUCanvasSize,
} from "../../../../../Specs/webgpu.js";

describe("Scene/Model/EdgeVisibilityRendering", function () {
  let scene;
  const edgeVisibilityTestData =
    "./Data/Models/glTF-2.0/EdgeVisibility/glTF-Binary/EdgeVisibility.glb";

  beforeAll(function () {
    scene = createScene();
  });

  afterAll(function () {
    scene.destroyForSpecs();
  });

  afterEach(function () {
    scene.primitives.removeAll();
    scene._enableEdgeVisibility = true;
  });

  function waitForModelReady(model) {
    return pollToPromise(function () {
      scene.renderForSpecs();
      return model.ready;
    });
  }

  async function loadEdgeVisibilityModel(edgeDisplayMode) {
    const model = await Model.fromGltfAsync({
      url: edgeVisibilityTestData,
      modelMatrix: Transforms.eastNorthUpToFixedFrame(
        Cartesian3.fromDegrees(0.0, 0.0, 100.0),
      ),
    });
    if (defined(edgeDisplayMode)) {
      model.edgeDisplayMode = edgeDisplayMode;
    }

    scene.primitives.add(model);
    await waitForModelReady(model);
    return model;
  }

  function getEdgeCommands(model) {
    return model._sceneGraph._runtimeNodes
      .flatMap((node) => node.runtimePrimitives)
      .map((runtimePrimitive) => runtimePrimitive.drawCommand._edgeCommand)
      .filter((edgeCommand) => defined(edgeCommand));
  }

  it("SURFACES_ONLY builds no edge geometry and does not enable scene edge visibility", async function () {
    scene._enableEdgeVisibility = false;
    const model = await loadEdgeVisibilityModel();
    scene.renderForSpecs();

    expect(model._edgeGeometryNeeded).toBe(false);
    expect(getEdgeCommands(model).length).toBe(0);
    expect(scene.frameState.edgeVisibilityRequested).toBe(false);
    expect(scene._enableEdgeVisibility).toBe(false);
  });

  it("builds edge geometry when edges become displayed and destroys it when hidden again", async function () {
    scene._enableEdgeVisibility = false;
    const model = await loadEdgeVisibilityModel();
    scene.renderForSpecs();
    expect(getEdgeCommands(model).length).toBe(0);

    model.edgeDisplayMode = EdgeDisplayMode.SURFACES_AND_EDGES;
    scene.renderForSpecs();
    const edgeCommands = getEdgeCommands(model);
    expect(edgeCommands.length).toBeGreaterThan(0);
    expect(scene.frameState.edgeVisibilityRequested).toBe(true);
    expect(scene._enableEdgeVisibility).toBe(true);

    // EDGES_ONLY <-> SURFACES_AND_EDGES needs no rebuild.
    model.edgeDisplayMode = EdgeDisplayMode.EDGES_ONLY;
    scene.renderForSpecs();
    expect(getEdgeCommands(model)).toEqual(edgeCommands);
    expect(scene.frameState.edgeVisibilityRequested).toBe(false);

    model.edgeDisplayMode = EdgeDisplayMode.SURFACES_ONLY;
    scene.renderForSpecs();
    expect(getEdgeCommands(model).length).toBe(0);
    for (const edgeCommand of edgeCommands) {
      expect(edgeCommand.command.vertexArray.isDestroyed()).toBe(true);
    }
  });

  it("builds edge geometry for snapping in SURFACES_ONLY without enabling scene edge visibility", async function () {
    scene._enableEdgeVisibility = false;
    const model = await loadEdgeVisibilityModel();
    scene.renderForSpecs();
    expect(getEdgeCommands(model).length).toBe(0);

    // Simulate the model being updated during a snap pass.
    const frameState = scene.frameState;
    frameState.passes.snap = true;
    model.update(frameState);
    frameState.passes.snap = false;

    expect(model._edgeGeometryNeededForSnapping).toBe(true);
    const edgeCommands = getEdgeCommands(model);
    expect(edgeCommands.length).toBeGreaterThan(0);

    // Edges stay hidden and the snap latch survives a color render.
    scene.renderForSpecs();
    expect(getEdgeCommands(model)).toEqual(edgeCommands);
    expect(scene.frameState.edgeVisibilityRequested).toBe(false);
    expect(scene._enableEdgeVisibility).toBe(false);
    const edgePasses = scene.frameState.commandList.filter(
      (command) =>
        command.pass === Pass.CESIUM_3D_TILE_EDGES ||
        command.pass === Pass.CESIUM_3D_TILE_EDGES_DIRECT,
    );
    expect(edgePasses.length).toBe(0);

    // Hiding edges after they were displayed keeps them for snapping.
    model.edgeDisplayMode = EdgeDisplayMode.SURFACES_AND_EDGES;
    scene.renderForSpecs();
    expect(getEdgeCommands(model)).toEqual(edgeCommands);
    expect(scene.frameState.edgeVisibilityRequested).toBe(true);
    expect(scene._enableEdgeVisibility).toBe(true);
    model.edgeDisplayMode = EdgeDisplayMode.SURFACES_ONLY;
    scene.renderForSpecs();
    expect(getEdgeCommands(model)).toEqual(edgeCommands);
    expect(scene.frameState.edgeVisibilityRequested).toBe(false);
  });

  it("validates u_isEdgePass uniform and framebuffer attachments", async function () {
    const model = await loadEdgeVisibilityModel();
    model.edgeDisplayMode = EdgeDisplayMode.SURFACES_AND_EDGES;

    scene._enableEdgeVisibility = true;
    scene.renderForSpecs();

    const commands = scene.frameState.commandList;
    let edgeCommand;
    let regularCommand;

    for (let i = 0; i < commands.length; i++) {
      const command = commands[i];
      if (command.pass === Pass.CESIUM_3D_TILE_EDGES) {
        edgeCommand = command;
      } else if (
        command.pass === Pass.OPAQUE ||
        command.pass === Pass.CESIUM_3D_TILE
      ) {
        regularCommand = command;
      }
    }

    expect(edgeCommand).toBeDefined();
    expect(regularCommand).toBeDefined();

    if (
      edgeCommand &&
      edgeCommand.uniformMap &&
      edgeCommand.uniformMap.u_isEdgePass
    ) {
      expect(edgeCommand.uniformMap.u_isEdgePass()).toBe(true);
    }

    if (
      regularCommand &&
      regularCommand.uniformMap &&
      regularCommand.uniformMap.u_isEdgePass
    ) {
      expect(regularCommand.uniformMap.u_isEdgePass()).toBe(false);
    }

    // Verify edge framebuffer attachments are not default textures
    expect(scene._view.edgeFramebuffer).toBeDefined();
    const edgeFramebuffer = scene._view.edgeFramebuffer;
    expect(edgeFramebuffer.colorTexture).not.toBe(scene.context.defaultTexture);

    if (edgeFramebuffer._supportsMRT && edgeFramebuffer.idTexture) {
      expect(edgeFramebuffer.idTexture).not.toBe(scene.context.defaultTexture);
    }
  });

  it("writes edge color, type, and depth to the same pixels", async function () {
    await withWebGPUCanvasSize(scene, 96, 96, async () => {
      const model = await loadEdgeVisibilityModel(
        EdgeDisplayMode.SURFACES_AND_EDGES,
      );
      scene.camera.viewBoundingSphere(
        model.boundingSphere,
        new HeadingPitchRange(0.5, -0.65, 0),
      );
      await renderWebGPUFrame(scene);

      const { context } = scene;
      const { framebuffer } = scene._view.edgeFramebuffer;
      const readAttachment = (colorAttachment) =>
        readWebGPUPixels(context, () => {}, { framebuffer, colorAttachment });
      const colors = await readAttachment(0);
      const types = await readAttachment(1);
      const depths = await readAttachment(2);
      const edgePixel = types.findIndex(
        (value, index) => index % 4 === 0 && value > 0,
      );

      expect(edgePixel).toBeGreaterThanOrEqual(0);
      expect(colors[edgePixel + 3]).toBeGreaterThan(0);
      expect(depths[edgePixel]).toBeGreaterThan(0);
    });
  });

  it("composites the rendered edge colors onto the visible model", async function () {
    await withWebGPUCanvasSize(scene, 96, 96, async () => {
      const model = await loadEdgeVisibilityModel();
      scene.camera.viewBoundingSphere(
        model.boundingSphere,
        new HeadingPitchRange(0.5, -0.65, 0),
      );
      const surface = await readWebGPUScenePixels(scene);
      model.edgeDisplayMode = EdgeDisplayMode.SURFACES_AND_EDGES;
      const composited = await readWebGPUScenePixels(scene);
      const edgeFramebuffer = scene._view.edgeFramebuffer;
      const { context } = scene;
      const edgeColors = await readWebGPUPixels(context, () => {}, {
        framebuffer: edgeFramebuffer.framebuffer,
      });

      expect(context.uniformState.edgeColorTexture).toBe(
        edgeFramebuffer.colorTexture,
      );
      expect(context.uniformState.edgeIdTexture).toBe(
        edgeFramebuffer.idTexture,
      );
      expect(context.uniformState.edgeDepthTexture).toBe(
        edgeFramebuffer.depthTexture,
      );
      const compositedEdge = edgeColors.findIndex(
        (value, index) =>
          index % 4 === 3 &&
          value > 0 &&
          [1, 2, 3].some(
            (channel) =>
              surface[index - channel] !== composited[index - channel],
          ) &&
          [1, 2, 3].every(
            (channel) =>
              edgeColors[index - channel] === composited[index - channel],
          ),
      );
      expect(compositedEdge).toBeGreaterThanOrEqual(0);
    });
  });

  it("SURFACES_ONLY produces no edge commands", async function () {
    const model = await loadEdgeVisibilityModel();
    model.edgeDisplayMode = EdgeDisplayMode.SURFACES_ONLY;

    scene._enableEdgeVisibility = true;
    scene.renderForSpecs();

    const commands = scene.frameState.commandList;
    let hasEdgeCommand = false;
    let hasSurfaceCommand = false;

    for (let i = 0; i < commands.length; i++) {
      const command = commands[i];
      if (
        command.pass === Pass.CESIUM_3D_TILE_EDGES ||
        command.pass === Pass.CESIUM_3D_TILE_EDGES_DIRECT
      ) {
        hasEdgeCommand = true;
      }
      if (
        command.pass === Pass.OPAQUE ||
        command.pass === Pass.CESIUM_3D_TILE
      ) {
        hasSurfaceCommand = true;
      }
    }

    expect(hasEdgeCommand).toBe(false);
    expect(hasSurfaceCommand).toBe(true);
  });

  it("SURFACES_AND_EDGES produces both surface and MRT edge commands", async function () {
    const model = await loadEdgeVisibilityModel();
    model.edgeDisplayMode = EdgeDisplayMode.SURFACES_AND_EDGES;

    scene._enableEdgeVisibility = true;
    scene.renderForSpecs();

    const commands = scene.frameState.commandList;
    let hasMRTEdgeCommand = false;
    let hasDirectEdgeCommand = false;
    let hasSurfaceCommand = false;

    for (let i = 0; i < commands.length; i++) {
      const command = commands[i];
      if (command.pass === Pass.CESIUM_3D_TILE_EDGES) {
        hasMRTEdgeCommand = true;
      }
      if (command.pass === Pass.CESIUM_3D_TILE_EDGES_DIRECT) {
        hasDirectEdgeCommand = true;
      }
      if (
        command.pass === Pass.OPAQUE ||
        command.pass === Pass.CESIUM_3D_TILE
      ) {
        hasSurfaceCommand = true;
      }
    }

    expect(hasMRTEdgeCommand).toBe(true);
    expect(hasDirectEdgeCommand).toBe(false);
    expect(hasSurfaceCommand).toBe(true);
  });

  it("EDGES_ONLY produces only direct edge commands with no surface commands", async function () {
    const model = await loadEdgeVisibilityModel();
    model.edgeDisplayMode = EdgeDisplayMode.EDGES_ONLY;

    scene._enableEdgeVisibility = true;
    scene.renderForSpecs();

    const commands = scene.frameState.commandList;
    let hasMRTEdgeCommand = false;
    let hasDirectEdgeCommand = false;
    let hasSurfaceCommand = false;

    for (let i = 0; i < commands.length; i++) {
      const command = commands[i];
      if (command.pass === Pass.CESIUM_3D_TILE_EDGES) {
        hasMRTEdgeCommand = true;
      }
      if (command.pass === Pass.CESIUM_3D_TILE_EDGES_DIRECT) {
        hasDirectEdgeCommand = true;
      }
      if (
        command.pass === Pass.OPAQUE ||
        command.pass === Pass.CESIUM_3D_TILE
      ) {
        hasSurfaceCommand = true;
      }
    }

    expect(hasMRTEdgeCommand).toBe(false);
    expect(hasDirectEdgeCommand).toBe(true);
    expect(hasSurfaceCommand).toBe(false);
  });

  it("SURFACES_AND_EDGES enables scene edge visibility for a standalone model", async function () {
    scene._enableEdgeVisibility = false;
    await loadEdgeVisibilityModel(EdgeDisplayMode.SURFACES_AND_EDGES);
    scene.renderForSpecs();

    expect(scene._enableEdgeVisibility).toBe(true);
  });

  it("SURFACES_AND_EDGES enables scene edge visibility when draw commands are built in prePassesUpdate", async function () {
    const model = await Model.fromGltfAsync({
      url: edgeVisibilityTestData,
      modelMatrix: Transforms.eastNorthUpToFixedFrame(
        Cartesian3.fromDegrees(0.0, 0.0, 100.0),
      ),
    });
    model.edgeDisplayMode = EdgeDisplayMode.SURFACES_AND_EDGES;

    // Mimic Cesium3DTileset: tile content updates (and builds draw commands)
    // in prePassesUpdate, before Scene resets frameState.edgeVisibilityRequested.
    scene.primitives.add({
      prePassesUpdate: (frameState) => model.update(frameState),
      update: (frameState) => model.update(frameState),
      isDestroyed: () => false,
      destroy: () => model.destroy(),
    });
    await waitForModelReady(model);
    // Let one-time post-ready rebuilds (e.g. texturesLoaded) settle.
    scene.renderForSpecs();
    scene.renderForSpecs();

    // Force the next draw-command build to happen in prePassesUpdate.
    scene._enableEdgeVisibility = false;
    model.resetDrawCommands();
    scene.renderForSpecs();

    expect(scene._enableEdgeVisibility).toBe(true);
  });

  it("EDGES_ONLY does not enable scene edge visibility", async function () {
    scene._enableEdgeVisibility = false;
    await loadEdgeVisibilityModel(EdgeDisplayMode.EDGES_ONLY);
    scene.renderForSpecs();

    expect(scene._enableEdgeVisibility).toBe(false);
  });

  [EdgeDisplayMode.SURFACES_ONLY, EdgeDisplayMode.EDGES_ONLY].forEach(
    function (initialMode) {
      it(`initializes the edge framebuffer on the first requested frame after switching from mode ${initialMode} to SURFACES_AND_EDGES`, async function () {
        // Use a fresh scene so earlier specs cannot leave an allocated MRT.
        const requestRenderScene = createScene();
        try {
          const model = await Model.fromGltfAsync({
            url: edgeVisibilityTestData,
            edgeDisplayMode: initialMode,
            modelMatrix: Transforms.eastNorthUpToFixedFrame(
              Cartesian3.fromDegrees(0.0, 0.0, 100.0),
            ),
          });
          requestRenderScene.primitives.add(model);
          await pollToPromise(function () {
            requestRenderScene.renderForSpecs();
            return model.ready;
          });
          requestRenderScene.renderForSpecs();
          requestRenderScene.renderForSpecs();

          const edgeFramebuffer = requestRenderScene._view.edgeFramebuffer;
          expect(edgeFramebuffer.framebuffer).toBeUndefined();

          requestRenderScene.requestRenderMode = true;
          requestRenderScene.maximumRenderTimeChange = Infinity;
          model.edgeDisplayMode = EdgeDisplayMode.SURFACES_AND_EDGES;
          requestRenderScene.requestRender();
          requestRenderScene.renderForSpecs();

          expect(edgeFramebuffer.framebuffer).toBeDefined();
          expect(edgeFramebuffer.colorTexture).toBeDefined();
          expect(edgeFramebuffer.idTexture).toBeDefined();
          expect(edgeFramebuffer.depthTexture).toBeDefined();
        } finally {
          requestRenderScene.destroyForSpecs();
        }
      });
    },
  );

  it("registers edge vertex array as a pipeline resource and destroys it on draw command rebuild", async function () {
    const model = await loadEdgeVisibilityModel();
    model.edgeDisplayMode = EdgeDisplayMode.SURFACES_AND_EDGES;

    scene._enableEdgeVisibility = true;
    scene.renderForSpecs();

    const runtimePrimitives = model._sceneGraph._runtimeNodes.flatMap(
      (node) => node.runtimePrimitives,
    );
    const edgeVertexArrays = runtimePrimitives
      .map((runtimePrimitive) => runtimePrimitive.drawCommand._edgeCommand)
      .filter((edgeCommand) => defined(edgeCommand))
      .map((edgeCommand) => edgeCommand.command.vertexArray);

    expect(edgeVertexArrays.length).toBeGreaterThan(0);
    for (const vertexArray of edgeVertexArrays) {
      expect(model._pipelineResources).toContain(vertexArray);
    }

    // Rebuild must destroy the previous edge vertex arrays.
    model.resetDrawCommands();
    scene.renderForSpecs();

    for (const vertexArray of edgeVertexArrays) {
      expect(vertexArray.isDestroyed()).toBe(true);
    }
  });

  it("does not leak GPU buffers on draw command rebuilds or model destroy", async function () {
    const model = await loadEdgeVisibilityModel();
    model.edgeDisplayMode = EdgeDisplayMode.SURFACES_AND_EDGES;

    scene._enableEdgeVisibility = true;
    scene.renderForSpecs();

    // Warm up so lazy scene-lifetime resources exist before instrumenting.
    model.resetDrawCommands();
    scene.renderForSpecs();
    scene.renderForSpecs();
    scene.renderForSpecs();

    const { device } = scene.context;
    const createBuffer = device.createBuffer.bind(device);
    const liveBuffers = new Set();
    device.createBuffer = function (descriptor) {
      const buffer = createBuffer(descriptor);
      const destroyBuffer = buffer.destroy.bind(buffer);
      liveBuffers.add(buffer);
      buffer.destroy = function () {
        liveBuffers.delete(buffer);
        destroyBuffer();
      };
      return buffer;
    };

    try {
      // This rebuild recreates all of the model's buffers, so all are tracked.
      model.resetDrawCommands();
      scene.renderForSpecs();
      const steadyStateCount = liveBuffers.size;
      expect(steadyStateCount).toBeGreaterThan(0);

      // Rebuilds must free as many buffers as they create.
      for (let i = 0; i < 3; i++) {
        model.resetDrawCommands();
        scene.renderForSpecs();
        expect(liveBuffers.size).toEqual(steadyStateCount);
      }

      // Destroy must free every buffer the model created.
      scene.primitives.remove(model);
      expect(liveBuffers.size).toEqual(0);
    } finally {
      delete device.createBuffer;
    }
  });
});
