import {
  Cartesian2,
  Cartesian3,
  FixedFrameTransforms,
  Matrix4,
  Ray,
  VerticalExaggeration,
} from "@cesium/core";
import {
  EdgeDisplayMode,
  Pass,
  SceneTransforms,
  Snapping,
} from "../../index.js";
import { createWebGPUScene } from "../../../../Specs/createScene.js";
import createCanvas from "../../../../Specs/createCanvas.js";
import { withWebGPUValidation } from "../../../../Specs/webgpu.js";
import loadAndZoomToModelAsync from "./Model/loadAndZoomToModelAsync.js";

describe("Scene/Snapping", function () {
  const selectBestHit = Snapping._selectBestHit;
  const nearestSurfaceHit = Snapping._nearestSurfaceHit;
  const snapHitToWorld = Snapping._snapHitToWorld;

  function surfaceHit(x, y, depth, object) {
    return { object: object ?? {}, isEdge: false, depth: depth, x: x, y: y };
  }

  function edgeHit(x, y, depth, object) {
    return { object: object ?? {}, isEdge: true, depth: depth, x: x, y: y };
  }

  describe("selectBestHit", function () {
    it("returns a lone surface hit", function () {
      const hit = surfaceHit(1.0, 2.0, 10.0);
      expect(selectBestHit([hit])).toBe(hit);
    });

    it("prefers an edge over a closer surface at the same depth", function () {
      const surface = surfaceHit(0.0, 0.0, 10.0);
      const edge = edgeHit(4.0, 0.0, 10.0);
      expect(selectBestHit([surface, edge])).toBe(edge);
    });

    it("selects the edge closest to the cursor", function () {
      const nearEdge = edgeHit(1.0, 1.0, 10.0);
      const farEdge = edgeHit(5.0, 0.0, 10.0);
      expect(selectBestHit([farEdge, nearEdge])).toBe(nearEdge);
    });

    it("selects the surface closest to the cursor when there are no edges", function () {
      const nearSurface = surfaceHit(0.0, 1.0, 10.0);
      const farSurface = surfaceHit(3.0, 3.0, 5.0);
      expect(selectBestHit([farSurface, nearSurface])).toBe(nearSurface);
    });

    it("does not snap through a surface under the cursor to a much deeper edge", function () {
      // Regression test: a far edge poking through a gap in a nearer
      // silhouette sits at the crosshair; the nearer surface must win.
      const nearSurface = surfaceHit(0.0, 0.0, 13.7);
      const farEdge = edgeHit(0.0, 0.0, 655.0);
      expect(selectBestHit([nearSurface, farEdge])).toBe(nearSurface);
    });

    it("keeps an edge that lies on the occluding surface", function () {
      const surface = surfaceHit(0.0, 0.0, 10.0);
      const edge = edgeHit(2.0, 0.0, 10.5);
      expect(selectBestHit([surface, edge])).toBe(edge);
    });

    it("keeps an edge at exactly the occluder depth", function () {
      const surface = surfaceHit(0.0, 0.0, 10.0);
      const edge = edgeHit(3.0, 0.0, 10.0);
      expect(selectBestHit([surface, edge])).toBe(edge);
    });

    it("allows snapping to a deep edge when the nearer surface is outside the occluder radius", function () {
      // A nearer object off to the side of the aperture must not gate out
      // the behind edge the user is aiming at.
      const offToTheSideSurface = surfaceHit(10.0, 0.0, 5.0);
      const behindEdge = edgeHit(0.0, 0.0, 100.0);
      expect(selectBestHit([offToTheSideSurface, behindEdge])).toBe(behindEdge);
    });

    it("falls back to the closest surface when all edges are occluded", function () {
      const nearSurface = surfaceHit(1.0, 0.0, 10.0);
      const otherSurface = surfaceHit(2.0, 2.0, 12.0);
      const occludedEdge = edgeHit(0.0, 0.0, 500.0);
      expect(selectBestHit([occludedEdge, otherSurface, nearSurface])).toBe(
        nearSurface,
      );
    });

    it("selects the closest edge when there are no surfaces", function () {
      // EDGES_ONLY display mode: no surface occluder, gate is a no-op.
      const nearEdge = edgeHit(1.0, 0.0, 400.0);
      const deepEdge = edgeHit(0.0, 2.0, 800.0);
      expect(selectBestHit([deepEdge, nearEdge])).toBe(nearEdge);
    });
  });

  describe("nearestSurfaceHit", function () {
    const object = {};

    it("returns undefined when there are no hits", function () {
      expect(nearestSurfaceHit([], object)).toBeUndefined();
    });

    it("returns undefined when the object has only edge hits", function () {
      const hits = [edgeHit(0.0, 0.0, 10.0, object)];
      expect(nearestSurfaceHit(hits, object)).toBeUndefined();
    });

    it("ignores surface hits belonging to other objects", function () {
      const otherObjectSurface = surfaceHit(0.0, 0.0, 10.0, {});
      expect(nearestSurfaceHit([otherObjectSurface], object)).toBeUndefined();
    });

    it("returns the same-object surface hit nearest the region center", function () {
      const nearSurface = surfaceHit(1.0, 1.0, 10.0, object);
      const farSurface = surfaceHit(3.0, 0.0, 5.0, object);
      const hits = [farSurface, nearSurface];
      expect(nearestSurfaceHit(hits, object)).toBe(nearSurface);
    });

    it("skips a closer edge hit and a closer other-object surface hit", function () {
      const edge = edgeHit(0.0, 0.0, 10.0, object);
      const otherObjectSurface = surfaceHit(1.0, 0.0, 10.0, {});
      const surface = surfaceHit(2.0, 2.0, 10.0, object);
      const hits = [edge, otherObjectSurface, surface];
      expect(nearestSurfaceHit(hits, object)).toBe(surface);
    });
  });

  describe("snapHitToWorld", function () {
    function createFakeScene(rayOrigin, rayDirection, cameraDirection) {
      return {
        camera: {
          directionWC: cameraDirection,
          getPickRay: function (coords, result) {
            if (!rayDirection) {
              return undefined;
            }
            result = result ?? new Ray();
            Cartesian3.clone(rayOrigin, result.origin);
            Cartesian3.clone(rayDirection, result.direction);
            return result;
          },
        },
      };
    }

    it("unprojects eye-space depth along an axis-aligned ray", function () {
      const scene = createFakeScene(
        Cartesian3.ZERO,
        new Cartesian3(0.0, 0.0, -1.0),
        new Cartesian3(0.0, 0.0, -1.0),
      );
      const hit = edgeHit(0.0, 0.0, 100.0);
      const position = snapHitToWorld(scene, new Cartesian2(0.0, 0.0), hit);
      expect(position).toEqualEpsilon(new Cartesian3(0.0, 0.0, -100.0), 1e-10);
    });

    it("converts perpendicular depth to distance along an off-axis ray", function () {
      // Ray at 60 degrees from the view direction: cos = 0.5, so the
      // along-ray distance is depth / 0.5 = 2 * depth.
      const cos = 0.5;
      const sin = Math.sqrt(1.0 - cos * cos);
      const rayDirection = new Cartesian3(sin, 0.0, -cos);
      const scene = createFakeScene(
        Cartesian3.ZERO,
        rayDirection,
        new Cartesian3(0.0, 0.0, -1.0),
      );
      const hit = edgeHit(0.0, 0.0, 100.0);
      const position = snapHitToWorld(scene, new Cartesian2(0.0, 0.0), hit);
      const expected = Cartesian3.multiplyByScalar(
        rayDirection,
        200.0,
        new Cartesian3(),
      );
      expect(position).toEqualEpsilon(expected, 1e-10);
    });

    it("offsets the pick ray by the hit's pixel offset", function () {
      const scene = createFakeScene(
        Cartesian3.ZERO,
        new Cartesian3(0.0, 0.0, -1.0),
        new Cartesian3(0.0, 0.0, -1.0),
      );
      spyOn(scene.camera, "getPickRay").and.callThrough();
      const hit = edgeHit(3.0, -2.0, 50.0);
      snapHitToWorld(scene, new Cartesian2(100.0, 200.0), hit);
      const coords = scene.camera.getPickRay.calls.argsFor(0)[0];
      expect(coords.x).toEqual(103.0);
      expect(coords.y).toEqual(198.0);
    });

    it("returns undefined when the pick ray is undefined", function () {
      const scene = createFakeScene(
        Cartesian3.ZERO,
        undefined,
        new Cartesian3(0.0, 0.0, -1.0),
      );
      const hit = edgeHit(0.0, 0.0, 100.0);
      expect(
        snapHitToWorld(scene, new Cartesian2(0.0, 0.0), hit),
      ).toBeUndefined();
    });

    it("returns undefined when the ray points away from the view direction", function () {
      const scene = createFakeScene(
        Cartesian3.ZERO,
        new Cartesian3(0.0, 0.0, 1.0),
        new Cartesian3(0.0, 0.0, -1.0),
      );
      const hit = edgeHit(0.0, 0.0, 100.0);
      expect(
        snapHitToWorld(scene, new Cartesian2(0.0, 0.0), hit),
      ).toBeUndefined();
    });
  });

  describe("snap", function () {
    it("throws without windowPosition", async function () {
      const fakeScene = {
        context: {},
        defaultView: {},
      };
      await expectAsync(
        Snapping.snap(fakeScene, undefined),
      ).toBeRejectedWithDeveloperError();
    });

    it("returns undefined for an empty scene", async function () {
      const scene = await createWebGPUScene();
      try {
        scene.renderForSpecs();
        const windowPosition = new Cartesian2(
          scene.drawingBufferWidth / 2,
          scene.drawingBufferHeight / 2,
        );
        expect(await scene.snap(windowPosition)).toBeUndefined();
      } finally {
        scene.destroyForSpecs();
      }
    });

    it("snaps to a model surface", async function () {
      // A canvas larger than the default snap window, so off-center window
      // coordinates produce sensible pick rays.
      const scene = await createWebGPUScene({ canvas: createCanvas(64, 64) });
      try {
        const model = await loadAndZoomToModelAsync(
          { url: "./Data/Models/glTF-2.0/BoxTextured/glTF/BoxTextured.gltf" },
          scene,
        );
        const windowPosition = new Cartesian2(
          scene.drawingBufferWidth / 2,
          scene.drawingBufferHeight / 2,
        );
        const result = await withWebGPUValidation(scene.context, () =>
          scene.snap(windowPosition),
        );
        expect(result).toBeDefined();
        expect(result.object.primitive).toBe(model);
        expect(result.isEdge).toBe(false);
        // For a surface snap, surfacePosition is the snap position itself.
        expect(result.surfacePosition).toBe(result.position);
        expect(result.screenPosition).toBeInstanceOf(Cartesian2);
        // The snapped world position must lie on the model.
        const distance = Cartesian3.distance(
          result.position,
          model.boundingSphere.center,
        );
        expect(distance).toBeLessThanOrEqual(
          model.boundingSphere.radius * 1.01,
        );
      } finally {
        scene.destroyForSpecs();
      }
    });

    it("snaps to a model edge when edges are displayed", async function () {
      const scene = await createWebGPUScene({ canvas: createCanvas(64, 64) });
      try {
        const model = await loadAndZoomToModelAsync(
          {
            url: "./Data/Models/glTF-2.0/EdgeVisibility/glTF-Binary/EdgeVisibility.glb",
          },
          scene,
        );
        model.edgeDisplayMode = EdgeDisplayMode.SURFACES_AND_EDGES;
        scene.renderForSpecs();
        const windowPosition = new Cartesian2(
          scene.drawingBufferWidth / 2,
          scene.drawingBufferHeight / 2,
        );
        const result = await withWebGPUValidation(scene.context, () =>
          scene.snap(windowPosition),
        );
        expect(result).toBeDefined();
        expect(result.object.primitive).toBe(model);
        expect(result.isEdge).toBe(true);
        // An adjacent surface fragment of the same object is visible, so
        // the edge snap carries a surface seed point on the model.
        expect(result.surfacePosition).toBeInstanceOf(Cartesian3);
        const distance = Cartesian3.distance(
          result.surfacePosition,
          model.boundingSphere.center,
        );
        expect(distance).toBeLessThanOrEqual(
          model.boundingSphere.radius * 1.01,
        );
      } finally {
        scene.destroyForSpecs();
      }
    });

    it("snaps to the displaced edge of a vertically exaggerated model", async function () {
      const scene = await createWebGPUScene({ canvas: createCanvas(128, 128) });
      try {
        const original = Cartesian3.fromDegrees(0, 0, 100);
        const model = await loadAndZoomToModelAsync(
          {
            url: "./Data/Models/glTF-2.0/EdgeVisibility/glTF-Binary/EdgeVisibility.glb",
            modelMatrix: FixedFrameTransforms.eastNorthUpToFixedFrame(original),
            scale: 10,
          },
          scene,
        );
        model.edgeDisplayMode = EdgeDisplayMode.EDGES_ONLY;
        scene.camera.lookAtTransform(Matrix4.IDENTITY);
        scene.camera.setView({
          destination: new Cartesian3(original.x + 80, -220, 0),
          orientation: {
            direction: Cartesian3.normalize(
              new Cartesian3(-40, 220, 0),
              new Cartesian3(),
            ),
            up: Cartesian3.UNIT_X,
          },
        });
        scene.renderForSpecs();
        const start = SceneTransforms.worldToWindowCoordinates(scene, original);
        const before = await withWebGPUValidation(scene.context, () =>
          scene.snap(start),
        );
        expect(before?.isEdge).toBeTrue();
        expect(before?.object.primitive).toBe(model);

        scene.verticalExaggeration = 2;
        scene.verticalExaggerationRelativeHeight = 20;
        scene.renderForSpecs();
        const end = SceneTransforms.worldToWindowCoordinates(
          scene,
          VerticalExaggeration.getPosition(
            before.position,
            scene.ellipsoid,
            2,
            20,
          ),
        );
        const after = await withWebGPUValidation(scene.context, () =>
          scene.snap(end),
        );
        expect(after?.isEdge).toBeTrue();
        expect(after?.object.primitive).toBe(model);
        expect(
          Cartesian3.distance(after.position, before.position),
        ).toBeGreaterThan(50);
        expect(
          await scene.snap(before.screenPosition, { width: 3 }),
        ).toBeUndefined();

        model.edgeDisplayMode = EdgeDisplayMode.SURFACES_AND_EDGES;
        await withWebGPUValidation(scene.context, async () => {
          scene.renderForSpecs();
          await scene.context.device.queue.onSubmittedWorkDone();
        });
      } finally {
        scene.destroyForSpecs();
      }
    });

    it("snaps to a model edge in SURFACES_ONLY mode while edges stay hidden", async function () {
      const scene = await createWebGPUScene({ canvas: createCanvas(64, 64) });
      try {
        const model = await loadAndZoomToModelAsync(
          {
            url: "./Data/Models/glTF-2.0/EdgeVisibility/glTF-Binary/EdgeVisibility.glb",
          },
          scene,
        );
        scene.renderForSpecs();
        // Edge geometry is built lazily; nothing exists before the snap.
        expect(model._edgeGeometryNeeded).toBe(false);
        expect(scene._enableEdgeVisibility).toBe(false);

        const windowPosition = new Cartesian2(
          scene.drawingBufferWidth / 2,
          scene.drawingBufferHeight / 2,
        );
        const result = await withWebGPUValidation(scene.context, () =>
          scene.snap(windowPosition),
        );
        expect(result).toBeDefined();
        expect(result.object.primitive).toBe(model);
        expect(result.isEdge).toBe(true);

        // The snap latched edge geometry on this model, but edges remain
        // hidden and the scene edge MRT stays off.
        scene.renderForSpecs();
        expect(model._edgeGeometryNeededForSnapping).toBe(true);
        expect(scene._enableEdgeVisibility).toBe(false);
        const edgeCommands = scene.frameState.commandList.filter(
          (command) =>
            command.pass === Pass.CESIUM_3D_TILE_EDGES ||
            command.pass === Pass.CESIUM_3D_TILE_EDGES_DIRECT,
        );
        expect(edgeCommands.length).toBe(0);
      } finally {
        scene.destroyForSpecs();
      }
    });

    it("returns undefined surfacePosition for an edge snap with no visible surfaces", async function () {
      const scene = await createWebGPUScene({ canvas: createCanvas(64, 64) });
      try {
        const model = await loadAndZoomToModelAsync(
          {
            url: "./Data/Models/glTF-2.0/EdgeVisibility/glTF-Binary/EdgeVisibility.glb",
          },
          scene,
        );
        model.edgeDisplayMode = EdgeDisplayMode.EDGES_ONLY;
        scene.renderForSpecs();
        const windowPosition = new Cartesian2(
          scene.drawingBufferWidth / 2,
          scene.drawingBufferHeight / 2,
        );
        const result = await withWebGPUValidation(scene.context, () =>
          scene.snap(windowPosition),
        );
        expect(result).toBeDefined();
        expect(result.isEdge).toBe(true);
        expect(result.surfacePosition).toBeUndefined();
      } finally {
        scene.destroyForSpecs();
      }
    });

    it("snaps to a model with planar fill materials", async function () {
      const scene = await createWebGPUScene({ canvas: createCanvas(64, 64) });
      try {
        const model = await loadAndZoomToModelAsync(
          {
            url: "./Data/Models/glTF-2.0/PlanarFill/glTF/planar-fill-polygons.gltf",
          },
          scene,
        );
        // Render a color frame first so the planar fill ID pre-pass runs
        // before the snap render.
        scene.renderForSpecs();
        const windowPosition = new Cartesian2(
          scene.drawingBufferWidth / 2,
          scene.drawingBufferHeight / 2,
        );
        const result = await withWebGPUValidation(scene.context, () =>
          scene.snap(windowPosition),
        );
        expect(result).toBeDefined();
        expect(result.object.primitive).toBe(model);
        // The asset also uses EXT_mesh_primitive_edge_visibility, so snap
        // prefers an edge.
        expect(result.isEdge).toBe(true);
        expect(result.position).toBeInstanceOf(Cartesian3);
      } finally {
        scene.destroyForSpecs();
      }
    });
  });
});
