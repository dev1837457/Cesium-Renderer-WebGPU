import {
  Cartesian2,
  Cartesian3,
  Cartographic,
  Color,
  Ellipsoid,
  FixedFrameTransforms,
  GeometryInstance,
  Math as CesiumMath,
  Matrix4,
  OrthographicFrustum,
  PerspectiveFrustum,
  Ray,
  Rectangle,
  RectangleGeometry,
  ShowGeometryInstanceAttribute,
} from "@cesium/core";
import {
  Cesium3DTilesVoxelProvider,
  Cesium3DTileStyle,
  EllipsoidSurfaceAppearance,
  Globe,
  MetadataComponentType,
  MetadataType,
  PointPrimitiveCollection,
  Primitive,
  SceneMode,
  SplitDirection,
  VoxelContent,
  VoxelPrimitive,
  VoxelShapeType,
} from "../../index.js";
import Cesium3DTilesTester from "../../../../Specs/Cesium3DTilesTester.js";
import createCanvas from "../../../../Specs/createCanvas.js";
import { createWebGPUScene } from "../../../../Specs/createScene.js";
import pollToPromise from "../../../../Specs/pollToPromise.js";

describe(
  "Scene/Pick",
  function () {
    describe("WebGPU", createPickingSpecs);

    function createPickingSpecs() {
      let scene;
      let primitives;
      let camera;
      const largeRectangle = Rectangle.fromDegrees(-1.0, -1.0, 1.0, 1.0);
      // In the 10-pixel viewport, leave the enlarged search area's nearest
      // pixel inside the primitive instead of placing it on a triangle edge.
      const pickSearchRectangle = Rectangle.fromDegrees(-2.0, -2.0, 2.0, 2.0);
      const smallRectangle = Rectangle.fromDegrees(
        -0.0001,
        -0.0001,
        0.0001,
        0.0001,
      );
      const offscreenRectangle = Rectangle.fromDegrees(
        -45.0002,
        -1.0002,
        -45.0001,
        -1.0001,
      );
      let primitiveRay;
      let offscreenRay;

      const batchedTilesetUrl =
        "Data/Cesium3DTiles/Batched/BatchedWithTransformBox/tileset.json";
      const pointCloudTilesetUrl =
        "Data/Cesium3DTiles/PointCloud/PointCloudWithTransform/tileset.json";
      const voxelTilesetUrl =
        "Data/Cesium3DTiles/Voxel/VoxelBox3DTiles/tileset.json";

      beforeAll(async function () {
        scene = await createWebGPUScene({
          canvas: createCanvas(10, 10),
        });
        primitives = scene.primitives;
        camera = scene.camera;

        camera.setView({
          destination: largeRectangle,
        });
        primitiveRay = new Ray(camera.positionWC, camera.directionWC);

        camera.setView({
          destination: offscreenRectangle,
        });
        offscreenRay = new Ray(camera.positionWC, camera.directionWC);
      });

      afterAll(function () {
        scene?.destroyForSpecs();
      });

      beforeEach(function () {
        scene.mode = SceneMode.SCENE3D;
        scene.morphTime = SceneMode.getMorphTime(scene.mode);

        // Note: Important the camera.frustum is set before camera.setView
        camera.frustum = new PerspectiveFrustum();
        camera.frustum.fov = CesiumMath.toRadians(60.0);
        camera.frustum.aspectRatio = 1.0;

        camera.setView({
          destination: largeRectangle,
        });
      });

      afterEach(function () {
        primitives.removeAll();
        scene.globe = undefined;
      });

      function createRectangle(height, rectangle) {
        const e = new Primitive({
          geometryInstances: new GeometryInstance({
            geometry: new RectangleGeometry({
              rectangle: rectangle,
              vertexFormat: EllipsoidSurfaceAppearance.VERTEX_FORMAT,
              granularity: CesiumMath.toRadians(20.0),
              height: height,
            }),
          }),
          appearance: new EllipsoidSurfaceAppearance({
            aboveGround: false,
          }),
          asynchronous: false,
        });

        primitives.add(e);

        return e;
      }

      function createLargeRectangle(height) {
        return createRectangle(height, largeRectangle);
      }

      function createSmallRectangle(height) {
        return createRectangle(height, smallRectangle);
      }

      async function createTileset(url) {
        const options = {
          maximumScreenSpaceError: 0,
          // Dynamic screen space error seems to cause a race condition in
          // waitForTilesLoaded.
          // See https://github.com/CesiumGS/cesium/issues/11732
          dynamicScreenSpaceError: false,
        };
        const tileset = await Cesium3DTilesTester.loadTileset(
          scene,
          url,
          options,
        );
        // The tilesets used in these tests have transforms that are not
        // what we want for our camera setup. Re-position the tileset
        // in view of the camera
        const cartographic = Rectangle.center(largeRectangle);
        const cartesian = Cartographic.toCartesian(cartographic);
        tileset.root.transform = Matrix4.IDENTITY;
        tileset.modelMatrix =
          FixedFrameTransforms.eastNorthUpToFixedFrame(cartesian);
        return Cesium3DTilesTester.waitForTilesLoaded(scene, tileset);
      }

      function createGlobe() {
        const globe = new Globe();
        scene.globe = globe;
        globe.depthTestAgainstTerrain = true;
        return pollToPromise(function () {
          scene.renderForSpecs();
          return globe.tilesLoaded;
        });
      }

      describe("pick", function () {
        it("throws when window position is undefined", async function () {
          await expectAsync(
            scene.pick(undefined),
          ).toBeRejectedWithDeveloperError();
        });

        it("reads bounded ID regions once and rejects incomplete and stale queries", async function () {
          const rectangle = createLargeRectangle(0);
          scene.renderForSpecs();
          const read = spyOn(scene.context, "readPixels").and.callThrough();
          const p = new Cartesian2(5, 5);
          const ids = await scene.capturePickIds(p, 5, 5);
          expect(read.calls.mostRecent().args[0].width).toBe(5);
          expect(ids.pick(p, 5, 5)?.primitive).toBe(rectangle);
          expect(ids.pick(p, 1, 1)?.primitive).toBe(rectangle);
          expect(ids.pick(p, 7, 7)).toBeUndefined();
          expect(read.calls.count()).toBe(1);
          const clipped = await scene.capturePickIds(Cartesian2.ZERO, 5, 5);
          expect(read.calls.mostRecent().args[0].width).toBe(3);
          expect(clipped.pick(Cartesian2.ZERO, 5, 5)).toEqual(await scene.pick(Cartesian2.ZERO, 5, 5));
          const outside = await scene.capturePickIds(new Cartesian2(-99, -99), 3, 3);
          expect(outside.pick(p)).toBeUndefined();
          scene.requestRender();
          expect(ids.isCurrent()).toBeFalse();
          expect(await scene.pick(p)).toBeDefined();
        });

        it("translates bounded overlay picks without moving the split or clipping the search", async function () {
          const target = await createWebGPUScene({ canvas: createCanvas(97, 65) });
          try {
            target.camera.setView({ destination: largeRectangle });
            const points = target.primitives.add(new PointPrimitiveCollection());
            const point = points.add({
              position: Cartesian3.fromDegrees(0, 0),
              pixelSize: 26,
              splitDirection: SplitDirection.RIGHT,
            });
            target.splitPosition = 0.5;
            target.renderForSpecs();
            const read = spyOn(target.context, "readPixels").and.callThrough();
            const full = await target.capturePickIds();
            const left = new Cartesian2(42, 32);
            const right = new Cartesian2(54, 32);
            expect(full.pick(left, 7, 7)).toBeUndefined();
            expect(full.pick(right, 7, 7)?.primitive).toBe(point);
            expect(await target.pick(left, 7, 7)).toBeUndefined();
            expect(read.calls.mostRecent().args[0].framebuffer.width).toBe(16);
            const region = await target.capturePickIds(right, 7, 7);
            expect(read.calls.mostRecent().args[0].framebuffer.height).toBe(16);
            expect(region.pick(right, 7, 7)?.primitive).toBe(point);
            expect(region.pick(right, 1, 1)?.primitive).toBe(point);
            expect(target.context.uniformState.splitPosition).toBe(48.5);
            expect(await target.pick(Cartesian2.ZERO, 7, 7)).toBeUndefined();
            expect(read.calls.mostRecent().args[0].width).toBe(4);
            // A larger request must stay on the original attachment.
            expect((await target.pick(right, 21, 21))?.primitive).toBe(point);
            expect(read.calls.mostRecent().args[0].framebuffer.width).toBe(97);
          } finally {
            target.destroyForSpecs();
          }
        });

        it("skips ID lookups for cleared pixels in direct and captured picks", async function () {
          scene.renderForSpecs();
          const lookup = spyOn(
            scene.context,
            "getObjectByPickColor",
          ).and.callThrough();
          const p = new Cartesian2(5, 5);
          expect(await scene.pick(p, 7, 7)).toBeUndefined();
          const ids = await scene.capturePickIds();
          expect(ids.pick(p, 7, 7)).toBeUndefined();
          expect(lookup).not.toHaveBeenCalled();
        });

        it("reuses the staging buffer for interactive pick regions", async function () {
          const rectangle = createLargeRectangle(0);
          scene.renderForSpecs();
          const map = spyOn(GPUBuffer.prototype, "mapAsync").and.callThrough();
          const p = new Cartesian2(5, 5);
          expect((await scene.pick(p, 7, 7))?.primitive).toBe(rectangle);
          const staging = map.calls.mostRecent().object;
          const ids = await scene.capturePickIds(p, 7, 7);
          expect(ids.pick(p, 7, 7)?.primitive).toBe(rectangle);
          expect(map.calls.mostRecent().object).toBe(staging);
          expect((await scene.pick(p, 3, 3))?.primitive).toBe(rectangle);
          expect(map.calls.mostRecent().object).toBe(staging);
        });

        it("picks unclassified overlays without packing terrain depth", async function () {
          await createGlobe();
          scene.globe.depthTestAgainstTerrain = false;
          const points = primitives.add(new PointPrimitiveCollection());
          const point = points.add({
            position: Cartesian3.fromDegrees(0, 0, 100),
            pixelSize: 6,
          });
          scene.renderForSpecs();
          const pack = spyOn(scene.defaultView.globeDepth, "executeCopyDepth").and.callThrough();
          const pixel = new Cartesian2(5, 5);
          const hit = await scene.pick(pixel);
          expect(hit?.primitive).toBe(point);
          expect(pack).not.toHaveBeenCalled();
          point.position = Cartesian3.fromDegrees(180, 0, 100);
          scene.renderForSpecs();
          expect(await scene.pick(pixel)).toBeUndefined();
          scene.globe.depthTestAgainstTerrain = true;
          // The ten-pixel globe uses a coarse ellipsoid mesh. Put the
          // point well behind its facets, including at the search edges.
          point.position = Cartesian3.fromDegrees(0, 0, -100000);
          scene.renderForSpecs();
          expect(await scene.pick(pixel)).toBeUndefined();
        });

        it("picks a primitive", async function () {
          const rectangle = createLargeRectangle(0.0);
          expect((await scene.pickForSpecs())?.primitive).toBe(rectangle);
        });

        it("picks a primitive with a modified pick search area", async function () {
          camera.setView({
            destination: Rectangle.fromDegrees(-10.0, -10.0, 10.0, 10.0),
          });

          const rectangle = createRectangle(0.0, pickSearchRectangle);

          const position = new Cartesian2(7, 7);
          expect((await scene.pick(position, 5, 5))?.primitive).toBe(rectangle);
          expect(await scene.pick(position, 3, 3)).toBeUndefined();
        });

        it("reuses the clipped ID search only for the captured view", async function () {
          camera.setView({
            destination: Rectangle.fromDegrees(-10, -10, 10, 10),
          });
          const rectangle = createRectangle(0, pickSearchRectangle);
          scene.renderForSpecs();
          const read = spyOn(scene.context, "readPixels").and.callThrough();
          const snapshot = await scene.capturePickIds();
          const position = new Cartesian2(7, 7);
          expect(snapshot.isCurrent()).toBeTrue();
          expect(snapshot.pick(position, 5, 5)?.primitive).toBe(rectangle);
          expect(snapshot.pick(position, 3, 3)).toBeUndefined();
          expect(snapshot.pick(Cartesian2.ZERO, 15, 15)?.primitive).toBe(
            rectangle,
          );
          expect(snapshot.pick(new Cartesian2(-10, -10))).toBeUndefined();
          expect(read.calls.count()).toBe(1);
          camera.moveRight(10);
          expect(snapshot.isCurrent()).toBeFalse();
          expect(snapshot.pick(position, 5, 5)).toBeUndefined();
          const moved = await scene.capturePickIds();
          scene.requestRender();
          expect(moved.isCurrent()).toBeFalse();
        });

        it("does not pick primitives when show is false", async function () {
          const rectangle = createLargeRectangle(0.0);
          rectangle.show = false;

          expect(await scene.pickForSpecs()).toBeUndefined();
        });

        it("does not pick primitives when alpha is zero", async function () {
          const rectangle = createLargeRectangle(0.0);
          rectangle.appearance.material.uniforms.color.alpha = 0.0;

          expect(await scene.pickForSpecs()).toBeUndefined();
        });

        it("picks the top primitive", async function () {
          createLargeRectangle(0.0);
          const rectangle2 = createLargeRectangle(1.0);

          expect((await scene.pickForSpecs())?.primitive).toBe(rectangle2);
        });

        it("picks in 2D", async function () {
          scene.morphTo2D(0.0);
          camera.setView({ destination: largeRectangle });
          const rectangle = createLargeRectangle(0.0);
          scene.renderForSpecs();
          expect((await scene.pickForSpecs())?.primitive).toBe(rectangle);
        });

        it("picks in 3D with orthographic projection", async function () {
          const frustum = new OrthographicFrustum();
          frustum.aspectRatio = 1.0;
          frustum.width = 20.0;
          camera.frustum = frustum;

          // force off center update
          expect(frustum.projectionMatrix).toBeDefined();

          camera.setView({ destination: largeRectangle });
          const rectangle = createLargeRectangle(0.0);
          scene.renderForSpecs();
          expect((await scene.pickForSpecs())?.primitive).toBe(rectangle);
        });

        it("picks a primitive async", async function () {
          const rectangle = createLargeRectangle(0.0);
          const picked = await scene.pickAsync(new Cartesian2(0, 0));
          expect(picked?.primitive).toBe(rectangle);
        });
        ["rejection", "timeout"].forEach((failure) => {
          it(`recovers from a readback ${failure}`, async function () {
            const rectangle = createLargeRectangle(0.0);
            const framebuffer = scene.defaultView.pickFramebuffer;
            const previousTimeout = framebuffer._readbackTimeoutMs;
            const mapAsync = spyOn(GPUBuffer.prototype, "mapAsync");
            framebuffer._readbackTimeoutMs = 25;

            try {
              if (failure === "timeout") {
                mapAsync.and.callFake(() => new Promise(() => {}));
              } else {
                mapAsync.and.rejectWith(new Error("GPU mapping failed."));
              }
              await expectAsync(
                scene.pickAsync(Cartesian2.ZERO),
              ).toBeRejectedWithError(
                failure === "timeout"
                  ? /Pixel readback timed out/
                  : /GPU mapping failed/,
              );
            } finally {
              framebuffer._readbackTimeoutMs = previousTimeout;
              mapAsync.and.callThrough();
            }

            scene.renderForSpecs();
            expect((await scene.pickAsync(Cartesian2.ZERO))?.primitive).toBe(
              rectangle,
            );
          });
        });
      });

      ["pickVoxelCoordinate", "pickMetadata", "pickPosition"].forEach(
        (pick) => {
          it(`recovers when ${pick} fails before submitting its frame`, async function () {
            const rectangle = createLargeRectangle(0.0);
            const execute = spyOn(scene, "updateAndExecuteCommands").and.stub();
            const resolve = spyOn(scene, "resolveFramebuffers").and.throwError(
              "Cannot resolve the pick framebuffer.",
            );
            const previousPickTranslucentDepth = scene.pickTranslucentDepth;
            try {
              scene.pickTranslucentDepth = true;
              const result =
                pick === "pickPosition"
                  ? scene.pickPosition(Cartesian2.ZERO)
                  : scene._picking[pick](
                      scene,
                      Cartesian2.ZERO,
                      pick === "pickMetadata" ? {} : undefined,
                    );
              await expectAsync(result).toBeRejectedWithError(
                "Cannot resolve the pick framebuffer.",
              );
              expect(scene.context._encoder).toBeUndefined();
              expect(scene.frameState.pickingMetadata).toBeFalse();
              expect(
                scene._environmentState.renderTranslucentDepthForPick,
              ).toBeFalse();
            } finally {
              scene.pickTranslucentDepth = previousPickTranslucentDepth;
              execute.and.callThrough();
              resolve.and.callThrough();
            }
            scene.renderForSpecs();
            expect((await scene.pickForSpecs())?.primitive).toBe(rectangle);
          });
        },
      );

      describe("pickVoxelCoordinate", function () {
        it("throws when window position is undefined", async function () {
          await expectAsync(
            scene._picking.pickVoxelCoordinate(scene, undefined),
          ).toBeRejectedWithDeveloperError();
        });

        it("picks a voxel coordinate from a VoxelPrimitive", async function () {
          const provider =
            await Cesium3DTilesVoxelProvider.fromUrl(voxelTilesetUrl);
          const primitive = new VoxelPrimitive({ provider });
          scene.primitives.add(primitive);
          scene.renderForSpecs();
          const voxelCoordinate = await scene._picking.pickVoxelCoordinate(
            scene,
            new Cartesian2(0, 0),
          );
          expect(voxelCoordinate).toEqual(new Uint8Array(4));
        });
      });

      describe("pickVoxel", function () {
        it("does not pick undefined window positions", async function () {
          await expectAsync(
            scene.pickVoxel(undefined),
          ).toBeRejectedWithDeveloperError();
        });

        it("picks a voxel cell from a VoxelPrimitive", async function () {
          const provider =
            await Cesium3DTilesVoxelProvider.fromUrl(voxelTilesetUrl);
          const modelMatrix = Matrix4.fromUniformScale(
            Ellipsoid.WGS84.maximumRadius,
          );
          const primitive = new VoxelPrimitive({ provider, modelMatrix });
          scene.primitives.add(primitive);
          await pollToPromise(function () {
            scene.renderForSpecs();
            const traversal = primitive._traversal;
            return traversal.isRenderable(traversal.rootNode);
          });
          {
            const result = await scene.pickAsync(Cartesian2.ZERO);
            expect(result.primitive).toBe(primitive);
          }
          // The pixels on either side of the horizontal midpoint hit adjacent cells.
          {
            const voxelCell = await scene.pickVoxel(new Cartesian2(5, 4));
            expect(voxelCell.tileIndex).toBe(0);
            expect(voxelCell.sampleIndex).toBe(3);
            expect(voxelCell.hasProperty("a")).toBe(true);
            expect(voxelCell.getProperty("a")).toEqual(new Float32Array(1));
          }
          expect(
            (await scene.pickVoxel(new Cartesian2(5, 5))).sampleIndex,
          ).toBe(1);
        });

        // A single tile of procedural data in a 2 km x 2 km x 20 m box. Each
        // sample stores its own sample index.
        const voxelTransform = Matrix4.multiplyByScale(
          FixedFrameTransforms.eastNorthUpToFixedFrame(
            Cartesian3.fromDegrees(0.0, 0.0),
          ),
          new Cartesian3(1000.0, 1000.0, 10.0),
          new Matrix4(),
        );
        const canvasCenter = new Cartesian2(5, 5);

        function createSingleTileProvider(options) {
          const {
            dimensions,
            paddingBefore = Cartesian3.ZERO,
            paddingAfter = Cartesian3.ZERO,
            componentType = MetadataComponentType.FLOAT32,
          } = options;
          const { x, y, z } = Cartesian3.add(
            Cartesian3.add(dimensions, paddingBefore, new Cartesian3()),
            paddingAfter,
            new Cartesian3(),
          );
          return {
            shape: VoxelShapeType.BOX,
            dimensions,
            paddingBefore,
            paddingAfter,
            names: ["index"],
            types: [MetadataType.SCALAR],
            componentTypes: [componentType],
            globalTransform: voxelTransform,
            maximumTileCount: 1,
            requestData: function () {
              const sampleCount = x * y * z;
              const data =
                componentType === MetadataComponentType.UINT8
                  ? new Uint8Array(sampleCount)
                  : new Float32Array(sampleCount);
              for (let i = 0; i < sampleCount; i++) {
                data[i] = i;
              }
              return Promise.resolve(VoxelContent.fromMetadataArray([data]));
            },
          };
        }

        async function addVoxelPrimitive(provider) {
          const primitive = new VoxelPrimitive({ provider });
          primitive.nearestSampling = true;
          scene.primitives.add(primitive);
          await pollToPromise(function () {
            scene.renderForSpecs();
            const traversal = primitive._traversal;
            return traversal.isRenderable(traversal.rootNode);
          });
          return primitive;
        }

        // Looks straight down at the top face of a cell from 2 m above it, so
        // the cell fills the whole canvas.
        function lookAtCell(dimensions, x, y) {
          const local = new Cartesian3(
            (2.0 * (x + 0.5)) / dimensions.x - 1.0,
            (2.0 * (y + 0.5)) / dimensions.y - 1.0,
            1.2,
          );
          camera.setView({
            destination: Matrix4.multiplyByPoint(
              voxelTransform,
              local,
              new Cartesian3(),
            ),
            orientation: {
              heading: 0.0,
              pitch: -CesiumMath.PI_OVER_TWO,
              roll: 0.0,
            },
          });
        }

        it("picks samples whose pick ids do not fit in 16 bits", async function () {
          const dimensions = new Cartesian3(256, 256, 1);
          const primitive = await addVoxelPrimitive(
            createSingleTileProvider({ dimensions }),
          );
          const cells = [
            [0, 0],
            [255, 254], // 65279
            [0, 255], // 65280
            [255, 255], // 65535, pick id 2^16
          ];
          for (const [x, y] of cells) {
            const sampleIndex = x + y * dimensions.x;
            lookAtCell(dimensions, x, y);
            {
              const voxelCell = await scene.pickVoxel(canvasCenter);
              expect(voxelCell).toBeDefined();
              expect(voxelCell.primitive).toBe(primitive);
              expect(voxelCell.tileIndex).toBe(0);
              expect(voxelCell.sampleIndex).toBe(sampleIndex);
              expect(voxelCell.getProperty("index")).toEqual(
                new Float32Array([sampleIndex]),
              );
            }
          }
        });

        it("picks samples whose pick ids do not fit in 24 bits", async function () {
          // The last sample has index 2^24 - 1, so its pick id is 2^24
          const dimensions = new Cartesian3(256, 256, 256);
          await addVoxelPrimitive(
            createSingleTileProvider({
              dimensions,
              componentType: MetadataComponentType.UINT8,
            }),
          );
          const topLayer = 255 * dimensions.x * dimensions.y;
          for (const [x, y] of [
            [0, 0],
            [255, 255],
          ]) {
            const sampleIndex = topLayer + x + y * dimensions.x;
            lookAtCell(dimensions, x, y);
            {
              const voxelCell = await scene.pickVoxel(canvasCenter);
              expect(voxelCell).toBeDefined();
              expect(voxelCell.sampleIndex).toBe(sampleIndex);
            }
          }
        });

        it("picks sample indices in padded tiles", async function () {
          // No padding after along y, so the last row of cells has sample
          // indices of at least 65280
          const dimensions = new Cartesian3(254, 255, 1);
          await addVoxelPrimitive(
            createSingleTileProvider({
              dimensions,
              paddingBefore: new Cartesian3(1, 1, 0),
              paddingAfter: new Cartesian3(1, 0, 0),
            }),
          );
          for (const [x, y] of [
            [0, 0],
            [0, 254], // 65281
            [253, 254], // 65534
          ]) {
            // Sample indices count the padding: the tile is 256 x 256 x 1
            const sampleIndex = x + 1 + (y + 1) * 256;
            lookAtCell(dimensions, x, y);
            {
              const voxelCell = await scene.pickVoxel(canvasCenter);
              expect(voxelCell).toBeDefined();
              expect(voxelCell.sampleIndex).toBe(sampleIndex);
              expect(voxelCell.getProperty("index")).toEqual(
                new Float32Array([sampleIndex]),
              );
            }
          }
        });

        it("decodes the tile index from the pick", async function () {
          const primitive = await addVoxelPrimitive(
            await Cesium3DTilesVoxelProvider.fromUrl(voxelTilesetUrl),
          );
          const traversal = primitive._traversal;
          const keyframeNode = traversal.findKeyframeNode(0);
          const findKeyframeNode = spyOn(
            traversal,
            "findKeyframeNode",
          ).and.returnValue(keyframeNode);
          // The tileset has a single 2 x 2 x 2 tile. Tile 2^21 does not exist,
          // but the decoding does not depend on it, and the pick id,
          // 2^21 * 8 + 7 + 1 = 2^24 + 8, is above 2^24.
          const tileIndex = 2097152;
          const sampleIndex = 7;
          spyOn(scene, "pick").and.returnValue({ primitive });
          spyOn(scene._picking, "pickVoxelCoordinate").and.returnValue(
            new Uint8Array([1, 0, 0, 8]),
          );

          const voxelCell = await scene.pickVoxel(canvasCenter);
          expect(findKeyframeNode).toHaveBeenCalledWith(tileIndex);
          expect(voxelCell.tileIndex).toBe(tileIndex);
          expect(voxelCell.sampleIndex).toBe(sampleIndex);
        });

        it("discards a voxel pick when its primitive is removed during readback", async function () {
          const primitive = await addVoxelPrimitive(
            await Cesium3DTilesVoxelProvider.fromUrl(voxelTilesetUrl),
          );
          spyOn(scene, "pick").and.resolveTo({ primitive });
          spyOn(scene._picking, "pickVoxelCoordinate").and.callFake(
            async () => {
              scene.primitives.remove(primitive);
              return new Uint8Array([0, 0, 0, 1]);
            },
          );

          expect(await scene.pickVoxel(canvasCenter)).toBeUndefined();
        });

        it("returns undefined when no voxel sample is rendered at the pick position", async function () {
          const primitive = await addVoxelPrimitive(
            await Cesium3DTilesVoxelProvider.fromUrl(voxelTilesetUrl),
          );
          const findKeyframeNode = spyOn(
            primitive._traversal,
            "findKeyframeNode",
          ).and.callThrough();
          spyOn(scene, "pick").and.returnValue({ primitive });
          spyOn(scene._picking, "pickVoxelCoordinate").and.returnValue(
            new Uint8Array(4),
          );

          expect(await scene.pickVoxel(canvasCenter)).toBeUndefined();
          expect(findKeyframeNode).not.toHaveBeenCalled();
        });
      });

      describe("drillPick", function () {
        it("drill picks a primitive with a modified pick search area", async function () {
          camera.setView({
            destination: Rectangle.fromDegrees(-10.0, -10.0, 10.0, 10.0),
          });

          const rectangle = createRectangle(0.0, pickSearchRectangle);

          const position = new Cartesian2(7, 7);
          const hits = await scene.drillPick(position, undefined, 5, 5);
          expect(hits.map((hit) => hit.primitive)).toEqual([rectangle]);
          expect(await scene.drillPick(position, undefined, 3, 3)).toEqual([]);
        });

        it("does not drill pick undefined window positions", async function () {
          await expectAsync(
            scene.drillPick(undefined),
          ).toBeRejectedWithDeveloperError();
        });

        it("drill picks multiple objects", async function () {
          const rectangle1 = createLargeRectangle(0.0);
          const rectangle2 = createLargeRectangle(1.0);
          const picked = await scene.drillPick(new Cartesian2(5, 5));
          expect(picked.map((hit) => hit.primitive)).toEqual([
            rectangle2,
            rectangle1,
          ]);
          expect(rectangle1.show).toBeTrue();
          expect(rectangle2.show).toBeTrue();
        });

        it("does not drill pick when show is false", async function () {
          const rectangle1 = createLargeRectangle(0.0);
          const rectangle2 = createLargeRectangle(1.0);
          rectangle2.show = false;

          const hits = await scene.drillPick(new Cartesian2(0, 0));
          expect(hits.map((hit) => hit.primitive)).toEqual([rectangle1]);
        });

        it("does not drill pick when alpha is zero", async function () {
          const rectangle1 = createLargeRectangle(0.0);
          const rectangle2 = createLargeRectangle(1.0);
          rectangle2.appearance.material.uniforms.color.alpha = 0.0;

          const hits = await scene.drillPick(new Cartesian2(0, 0));
          expect(hits.map((hit) => hit.primitive)).toEqual([rectangle1]);
        });

        it("can drill pick batched Primitives with show attribute", async function () {
          const geometry = new RectangleGeometry({
            rectangle: Rectangle.fromDegrees(-50.0, -50.0, 50.0, 50.0),
            granularity: CesiumMath.toRadians(20.0),
            vertexFormat: EllipsoidSurfaceAppearance.VERTEX_FORMAT,
            height: 0.0,
          });

          const geometryWithHeight = new RectangleGeometry({
            rectangle: Rectangle.fromDegrees(-50.0, -50.0, 50.0, 50.0),
            granularity: CesiumMath.toRadians(20.0),
            vertexFormat: EllipsoidSurfaceAppearance.VERTEX_FORMAT,
            height: 20.0,
          });

          const instance1 = new GeometryInstance({
            id: 1,
            geometry: geometry,
            attributes: {
              show: new ShowGeometryInstanceAttribute(true),
            },
          });

          const instance2 = new GeometryInstance({
            id: 2,
            geometry: geometry,
            attributes: {
              show: new ShowGeometryInstanceAttribute(false),
            },
          });

          const instance3 = new GeometryInstance({
            id: 3,
            geometry: geometryWithHeight,
            attributes: {
              show: new ShowGeometryInstanceAttribute(true),
            },
          });

          const primitive = primitives.add(
            new Primitive({
              geometryInstances: [instance1, instance2, instance3],
              asynchronous: false,
              appearance: new EllipsoidSurfaceAppearance(),
            }),
          );

          {
            const pickedObjects = await scene.drillPick(Cartesian2.ZERO);
            expect(pickedObjects.length).toEqual(2);
            expect(pickedObjects[0].primitive).toEqual(primitive);
            expect(pickedObjects[0].id).toEqual(3);
            expect(pickedObjects[1].primitive).toEqual(primitive);
            expect(pickedObjects[1].id).toEqual(1);
          }
        });

        it("can drill pick without ID", async function () {
          const geometry = new RectangleGeometry({
            rectangle: Rectangle.fromDegrees(-50.0, -50.0, 50.0, 50.0),
            granularity: CesiumMath.toRadians(20.0),
            vertexFormat: EllipsoidSurfaceAppearance.VERTEX_FORMAT,
          });

          const instance1 = new GeometryInstance({
            geometry: geometry,
            attributes: {
              show: new ShowGeometryInstanceAttribute(true),
            },
          });

          const instance2 = new GeometryInstance({
            geometry: geometry,
            attributes: {
              show: new ShowGeometryInstanceAttribute(true),
            },
          });

          const primitive = primitives.add(
            new Primitive({
              geometryInstances: [instance1, instance2],
              asynchronous: false,
              appearance: new EllipsoidSurfaceAppearance(),
            }),
          );

          {
            const pickedObjects = await scene.drillPick(Cartesian2.ZERO);
            expect(pickedObjects.length).toEqual(1);
            expect(pickedObjects[0].primitive).toEqual(primitive);
          }
        });

        it("can drill pick batched Primitives without show attribute", async function () {
          const geometry = new RectangleGeometry({
            rectangle: Rectangle.fromDegrees(-50.0, -50.0, 50.0, 50.0),
            granularity: CesiumMath.toRadians(20.0),
            vertexFormat: EllipsoidSurfaceAppearance.VERTEX_FORMAT,
            height: 0.0,
          });

          const geometryWithHeight = new RectangleGeometry({
            rectangle: Rectangle.fromDegrees(-50.0, -50.0, 50.0, 50.0),
            granularity: CesiumMath.toRadians(20.0),
            vertexFormat: EllipsoidSurfaceAppearance.VERTEX_FORMAT,
            height: 20.0,
          });

          const instance1 = new GeometryInstance({
            id: 1,
            geometry: geometry,
          });

          const instance2 = new GeometryInstance({
            id: 2,
            geometry: geometry,
          });

          const instance3 = new GeometryInstance({
            id: 3,
            geometry: geometryWithHeight,
          });

          const primitive = primitives.add(
            new Primitive({
              geometryInstances: [instance1, instance2, instance3],
              asynchronous: false,
              appearance: new EllipsoidSurfaceAppearance(),
            }),
          );

          {
            const pickedObjects = await scene.drillPick(Cartesian2.ZERO);
            expect(pickedObjects.length).toEqual(1);
            expect(pickedObjects[0].primitive).toEqual(primitive);
            expect(pickedObjects[0].id).toEqual(3);
          }
        });

        it("stops drill picking when the limit is reached.", async function () {
          createLargeRectangle(0.0);
          const rectangle2 = createLargeRectangle(1.0);
          const rectangle3 = createLargeRectangle(2.0);
          const rectangle4 = createLargeRectangle(3.0);

          {
            const pickedObjects = await scene.drillPick(Cartesian2.ZERO, 3);
            expect(pickedObjects.length).toEqual(3);
            expect(pickedObjects[0].primitive).toEqual(rectangle4);
            expect(pickedObjects[1].primitive).toEqual(rectangle3);
            expect(pickedObjects[2].primitive).toEqual(rectangle2);
          }
        });

        it("stops drill picking when a picked object cannot be hidden", async function () {
          const rectangle = createLargeRectangle(0.0);
          Object.defineProperty(rectangle, "show", {
            get: () => true,
            set: () => {},
          });

          {
            const pickedObjects = await scene.drillPick(Cartesian2.ZERO);
            expect(pickedObjects.length).toEqual(1);
            expect(pickedObjects[0].primitive).toEqual(rectangle);
          }
        });
      });

      async function picksFromRayTileset(style) {
        const tileset = await createTileset(batchedTilesetUrl);
        tileset.style = style;
        {
          const result = await scene.pickFromRay(primitiveRay);
          const primitive = result.object.primitive;
          const position = result.position;

          expect(primitive).toBe(tileset);

          if (scene.context.depthTexture) {
            const minimumHeight = Cartesian3.fromRadians(0.0, 0.0).x;
            const maximumHeight = minimumHeight + 20.0; // Rough height of tile
            expect(position.x).toBeGreaterThan(minimumHeight);
            expect(position.x).toBeLessThan(maximumHeight);
            expect(position.y).toEqualEpsilon(0.0, CesiumMath.EPSILON5);
            expect(position.z).toEqualEpsilon(0.0, CesiumMath.EPSILON5);
          }
        }
      }

      describe("pickFromRay", function () {
        it("picks a tileset", function () {
          return picksFromRayTileset();
        });

        it("picks a translucent tileset", function () {
          const style = new Cesium3DTileStyle({
            color: 'color("white", 0.5)',
          });
          return picksFromRayTileset(style);
        });

        it("picks the globe", async function () {
          if (!scene.context.depthTexture) {
            return;
          }
          await createGlobe();
          {
            const result = await scene.pickFromRay(primitiveRay);
            expect(result.object).toBeUndefined();
            expect(result.position).toBeDefined();
            expect(result.position.x).toBeGreaterThan(
              Ellipsoid.WGS84.minimumRadius,
            );
            expect(result.position.y).toEqualEpsilon(0.0, CesiumMath.EPSILON5);
            expect(result.position.z).toEqualEpsilon(0.0, CesiumMath.EPSILON5);
          }
        });

        it("picks a primitive", async function () {
          const rectangle = createSmallRectangle(0.0);
          {
            const result = await scene.pickFromRay(primitiveRay);
            const primitive = result.object.primitive;
            const position = result.position;

            expect(primitive).toBe(rectangle);

            if (scene.context.depthTexture) {
              const expectedPosition = Cartesian3.fromRadians(0.0, 0.0);
              expect(position).toEqualEpsilon(
                expectedPosition,
                CesiumMath.EPSILON5,
              );
            }
          }
        });

        it("returns undefined if no primitives are picked", async function () {
          createLargeRectangle(0.0);
          {
            const result = await scene.pickFromRay(offscreenRay);
            expect(result).toBeUndefined();
          }
        });

        it("does not pick primitives when show is false", async function () {
          const rectangle = createLargeRectangle(0.0);
          rectangle.show = false;
          {
            const result = await scene.pickFromRay(primitiveRay);
            expect(result).toBeUndefined();
          }
        });

        it("does not pick primitives when alpha is zero", async function () {
          const rectangle = createLargeRectangle(0.0);
          rectangle.appearance.material.uniforms.color.alpha = 0.0;
          {
            const result = await scene.pickFromRay(primitiveRay);
            expect(result).toBeUndefined();
          }
        });

        it("picks the top primitive", async function () {
          createLargeRectangle(0.0);
          const rectangle2 = createLargeRectangle(1.0);
          {
            const result = await scene.pickFromRay(primitiveRay);
            expect(result.object.primitive).toBe(rectangle2);
          }
        });

        it("excludes objects", async function () {
          const rectangle1 = createLargeRectangle(0.0);
          const rectangle2 = createLargeRectangle(1.0);
          const rectangle3 = createLargeRectangle(2.0);
          const rectangle4 = createLargeRectangle(3.0);
          rectangle4.show = false;

          {
            const result = await scene.pickFromRay(primitiveRay, [
              rectangle2,
              rectangle3,
              rectangle4,
            ]);
            expect(result.object.primitive).toBe(rectangle1);
          }

          // Tests that rectangle4 does not get un-hidden
          {
            const result = await scene.pickFromRay(primitiveRay);
            expect(result.object.primitive).toBe(rectangle3);
          }
        });

        it("picks primitive that doesn't write depth", async function () {
          const collection = scene.primitives.add(
            new PointPrimitiveCollection(),
          );
          const point = collection.add({
            position: Cartographic.fromRadians(0.0, 0.0, 100.0),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          });
          {
            const result = await scene.pickFromRay(primitiveRay, [], 0.01);
            expect(result.object.primitive).toBe(point);
            expect(result.position).toBeUndefined();
          }
        });

        it("changes width", async function () {
          await createTileset(pointCloudTilesetUrl);
          {
            const result = await scene.pickFromRay(primitiveRay, [], 0.1);
            expect(result).toBeUndefined();
          }
          {
            const result = await scene.pickFromRay(primitiveRay, [], 1.0);
            expect(result).toBeDefined();
          }
        });

        it("throws if ray is undefined", function () {
          expect(function () {
            scene.pickFromRay(undefined);
          }).toThrowDeveloperError();
        });

        it("throws if scene camera is in 2D", function () {
          scene.morphTo2D(0.0);
          expect(function () {
            scene.pickFromRay(primitiveRay);
          }).toThrowDeveloperError();
        });

        it("throws if scene camera is in CV", function () {
          scene.morphToColumbusView(0.0);
          expect(function () {
            scene.pickFromRay(primitiveRay);
          }).toThrowDeveloperError();
        });
      });

      describe("drillPickFromRay", function () {
        it("drill picks a primitive", async function () {
          const rectangle = createSmallRectangle(0.0);
          const results = await scene.drillPickFromRay(primitiveRay);
          expect(results.length).toBe(1);
          expect(results[0]?.object.primitive).toBe(rectangle);
          expect(results[0]?.position).toEqualEpsilon(
            Cartesian3.fromRadians(0.0, 0.0),
            CesiumMath.EPSILON5,
          );
        });

        it("drill picks multiple primitives", async function () {
          const rectangle1 = createSmallRectangle(0.0);
          const rectangle2 = createSmallRectangle(1.0);
          {
            const results = await scene.drillPickFromRay(primitiveRay);
            expect(results.length).toBe(2);

            // rectangle2 is picked before rectangle1
            expect(results[0].object.primitive).toBe(rectangle2);
            expect(results[1].object.primitive).toBe(rectangle1);

            if (scene.context.depthTexture) {
              const rectangleCenter1 = Cartesian3.fromRadians(0.0, 0.0, 0.0);
              const rectangleCenter2 = Cartesian3.fromRadians(0.0, 0.0, 1.0);
              expect(results[0].position).toEqualEpsilon(
                rectangleCenter2,
                CesiumMath.EPSILON5,
              );
              expect(results[1].position).toEqualEpsilon(
                rectangleCenter1,
                CesiumMath.EPSILON5,
              );
            } else {
              expect(results[0].position).toBeUndefined();
              expect(results[1].position).toBeUndefined();
            }
          }
        });

        it("does not drill pick when show is false", async function () {
          const rectangle1 = createLargeRectangle(0.0);
          const rectangle2 = createLargeRectangle(1.0);
          rectangle2.show = false;
          {
            const results = await scene.drillPickFromRay(primitiveRay);
            expect(results.length).toEqual(1);
            expect(results[0].object.primitive).toEqual(rectangle1);
          }
        });

        it("does not drill pick when alpha is zero", async function () {
          const rectangle1 = createLargeRectangle(0.0);
          const rectangle2 = createLargeRectangle(1.0);
          rectangle2.appearance.material.uniforms.color.alpha = 0.0;
          {
            const results = await scene.drillPickFromRay(primitiveRay);
            expect(results.length).toEqual(1);
            expect(results[0].object.primitive).toEqual(rectangle1);
          }
        });

        it("returns empty array if no primitives are picked", async function () {
          createLargeRectangle(0.0);
          createLargeRectangle(1.0);
          {
            const results = await scene.drillPickFromRay(offscreenRay);
            expect(results.length).toEqual(0);
          }
        });

        it("can drill pick batched Primitives with show attribute", async function () {
          const geometry = new RectangleGeometry({
            rectangle: Rectangle.fromDegrees(-50.0, -50.0, 50.0, 50.0),
            granularity: CesiumMath.toRadians(20.0),
            vertexFormat: EllipsoidSurfaceAppearance.VERTEX_FORMAT,
            height: 0.0,
          });

          const geometryWithHeight = new RectangleGeometry({
            rectangle: Rectangle.fromDegrees(-50.0, -50.0, 50.0, 50.0),
            granularity: CesiumMath.toRadians(20.0),
            vertexFormat: EllipsoidSurfaceAppearance.VERTEX_FORMAT,
            height: 1.0,
          });

          const instance1 = new GeometryInstance({
            id: 1,
            geometry: geometry,
            attributes: {
              show: new ShowGeometryInstanceAttribute(true),
            },
          });

          const instance2 = new GeometryInstance({
            id: 2,
            geometry: geometry,
            attributes: {
              show: new ShowGeometryInstanceAttribute(false),
            },
          });

          const instance3 = new GeometryInstance({
            id: 3,
            geometry: geometryWithHeight,
            attributes: {
              show: new ShowGeometryInstanceAttribute(true),
            },
          });

          const primitive = primitives.add(
            new Primitive({
              geometryInstances: [instance1, instance2, instance3],
              asynchronous: false,
              appearance: new EllipsoidSurfaceAppearance(),
            }),
          );

          {
            const results = await scene.drillPickFromRay(primitiveRay);
            expect(results.length).toEqual(2);
            expect(results[0].object.primitive).toEqual(primitive);
            expect(results[0].object.id).toEqual(3);
            expect(results[1].object.primitive).toEqual(primitive);
            expect(results[1].object.id).toEqual(1);
          }
        });

        it("can drill pick without ID", async function () {
          const geometry = new RectangleGeometry({
            rectangle: Rectangle.fromDegrees(-50.0, -50.0, 50.0, 50.0),
            granularity: CesiumMath.toRadians(20.0),
            vertexFormat: EllipsoidSurfaceAppearance.VERTEX_FORMAT,
          });

          const instance1 = new GeometryInstance({
            geometry: geometry,
            attributes: {
              show: new ShowGeometryInstanceAttribute(true),
            },
          });

          const instance2 = new GeometryInstance({
            geometry: geometry,
            attributes: {
              show: new ShowGeometryInstanceAttribute(true),
            },
          });

          const primitive = primitives.add(
            new Primitive({
              geometryInstances: [instance1, instance2],
              asynchronous: false,
              appearance: new EllipsoidSurfaceAppearance(),
            }),
          );

          {
            const results = await scene.drillPickFromRay(primitiveRay);
            expect(results.length).toEqual(1);
            expect(results[0].object.primitive).toEqual(primitive);
          }
        });

        it("can drill pick batched Primitives without show attribute", async function () {
          const geometry = new RectangleGeometry({
            rectangle: Rectangle.fromDegrees(-50.0, -50.0, 50.0, 50.0),
            granularity: CesiumMath.toRadians(20.0),
            vertexFormat: EllipsoidSurfaceAppearance.VERTEX_FORMAT,
            height: 0.0,
          });

          const geometryWithHeight = new RectangleGeometry({
            rectangle: Rectangle.fromDegrees(-50.0, -50.0, 50.0, 50.0),
            granularity: CesiumMath.toRadians(20.0),
            vertexFormat: EllipsoidSurfaceAppearance.VERTEX_FORMAT,
            height: 1.0,
          });

          const instance1 = new GeometryInstance({
            id: 1,
            geometry: geometry,
          });

          const instance2 = new GeometryInstance({
            id: 2,
            geometry: geometry,
          });

          const instance3 = new GeometryInstance({
            id: 3,
            geometry: geometryWithHeight,
          });

          const primitive = primitives.add(
            new Primitive({
              geometryInstances: [instance1, instance2, instance3],
              asynchronous: false,
              appearance: new EllipsoidSurfaceAppearance(),
            }),
          );

          {
            const results = await scene.drillPickFromRay(primitiveRay);
            expect(results.length).toEqual(1);
            expect(results[0].object.primitive).toEqual(primitive);
            expect(results[0].object.id).toEqual(3);
          }
        });

        it("stops drill picking when the limit is reached.", async function () {
          createLargeRectangle(0.0);
          const rectangle2 = createLargeRectangle(1.0);
          const rectangle3 = createLargeRectangle(2.0);
          const rectangle4 = createLargeRectangle(3.0);

          {
            const results = await scene.drillPickFromRay(primitiveRay, 3);
            expect(results.length).toEqual(3);
            expect(results[0].object.primitive).toEqual(rectangle4);
            expect(results[1].object.primitive).toEqual(rectangle3);
            expect(results[2].object.primitive).toEqual(rectangle2);
          }
        });

        it("excludes objects", async function () {
          createLargeRectangle(0.0);
          const rectangle2 = createLargeRectangle(1.0);
          const rectangle3 = createLargeRectangle(2.0);
          const rectangle4 = createLargeRectangle(3.0);
          const rectangle5 = createLargeRectangle(4.0);
          {
            const results = await scene.drillPickFromRay(primitiveRay, 2, [
              rectangle5,
              rectangle3,
            ]);
            expect(results.length).toBe(2);
            expect(results[0].object.primitive).toBe(rectangle4);
            expect(results[1].object.primitive).toBe(rectangle2);
          }
        });

        it("changes width", async function () {
          await createTileset(pointCloudTilesetUrl);
          {
            const result = await scene.drillPickFromRay(primitiveRay, [], 0.1);
            expect(result.length).toBe(0);
          }
          {
            const result = await scene.drillPickFromRay(
              primitiveRay,
              Number.POSITIVE_INFINITY,
              [],
              1.0,
            );
            expect(result.length).toBe(1);
          }
        });

        it("throws if ray is undefined", function () {
          expect(function () {
            scene.drillPickFromRay(undefined);
          }).toThrowDeveloperError();
        });

        it("throws if scene camera is in 2D", function () {
          scene.morphTo2D(0.0);
          expect(function () {
            scene.drillPickFromRay(primitiveRay);
          }).toThrowDeveloperError();
        });

        it("throws if scene camera is in CV", function () {
          scene.morphToColumbusView(0.0);
          expect(function () {
            scene.drillPickFromRay(primitiveRay);
          }).toThrowDeveloperError();
        });
      });

      describe("sampleHeight", function () {
        it("samples height from tileset", async function () {
          if (!scene.sampleHeightSupported) {
            return;
          }

          const cartographic = new Cartographic(0.0, 0.0);
          await createTileset(batchedTilesetUrl);
          {
            const height = await scene.sampleHeight(cartographic);
            expect(height).toBeGreaterThan(0.0);
            expect(height).toBeLessThan(20.0); // Rough height of tile
          }
        });

        it("samples height from the globe", async function () {
          if (!scene.sampleHeightSupported) {
            return;
          }

          const cartographic = new Cartographic(0.0, 0.0);
          await createGlobe();
          {
            const height = await scene.sampleHeight(cartographic);
            expect(height).toBeDefined();
          }
        });

        it("samples height from primitive", async function () {
          createSmallRectangle(0.0);
          const height = await scene.sampleHeight(new Cartographic(0, 0));
          expect(height).toEqualEpsilon(0.0, CesiumMath.EPSILON3);
        });

        it("samples height from the top primitive", async function () {
          if (!scene.sampleHeightSupported) {
            return;
          }

          createSmallRectangle(0.0);
          createSmallRectangle(1.0);
          const cartographic = new Cartographic(0.0, 0.0);
          {
            const height = await scene.sampleHeight(cartographic);
            expect(height).toEqualEpsilon(1.0, CesiumMath.EPSILON3);
          }
        });

        it("returns undefined if no height is sampled", async function () {
          if (!scene.sampleHeightSupported) {
            return;
          }

          createSmallRectangle(0.0);
          const cartographic = new Cartographic(1.0, 0.0);
          {
            const height = await scene.sampleHeight(cartographic);
            expect(height).toBeUndefined();
          }
        });

        it("excludes objects", async function () {
          if (!scene.sampleHeightSupported) {
            return;
          }

          createSmallRectangle(0.0);
          const rectangle2 = createSmallRectangle(1.0);
          const rectangle3 = createSmallRectangle(2.0);
          const cartographic = new Cartographic(0.0, 0.0);
          {
            const height = await scene.sampleHeight(cartographic, [
              rectangle2,
              rectangle3,
            ]);
            expect(height).toEqualEpsilon(0.0, CesiumMath.EPSILON3);
          }
        });

        it("excludes primitive that doesn't write depth", async function () {
          if (!scene.sampleHeightSupported) {
            return;
          }

          const rectangle = createSmallRectangle(0.0);
          const height = 100.0;
          const cartographic = new Cartographic(0.0, 0.0, height);
          const collection = scene.primitives.add(
            new PointPrimitiveCollection(),
          );
          const point = collection.add({
            position: Cartographic.toCartesian(cartographic),
          });

          {
            const height = await scene.sampleHeight(cartographic);
            expect(height).toEqualEpsilon(height, CesiumMath.EPSILON3);
          }

          point.disableDepthTestDistance = Number.POSITIVE_INFINITY;
          {
            const height = await scene.sampleHeight(cartographic);
            expect(height).toEqualEpsilon(0.0, CesiumMath.EPSILON3);
          }

          rectangle.show = false;
          {
            const height = await scene.sampleHeight(cartographic);
            expect(height).toBeUndefined();
          }
        });

        it("changes width", async function () {
          if (!scene.sampleHeightSupported) {
            return;
          }

          const cartographic = new Cartographic(0.0, 0.0);
          await createTileset(pointCloudTilesetUrl);
          {
            const height = await scene.sampleHeight(cartographic, [], 0.1);
            expect(height).toBeUndefined();
          }
          {
            const height = await scene.sampleHeight(cartographic, [], 1.0);
            expect(height).toBeDefined();
          }
        });

        it("throws if position is undefined", async function () {
          if (!scene.sampleHeightSupported) {
            return;
          }

          await expectAsync(
            scene.sampleHeight(undefined),
          ).toBeRejectedWithDeveloperError();
        });

        it("throws if scene camera is in 2D", async function () {
          if (!scene.sampleHeightSupported) {
            return;
          }

          scene.morphTo2D(0.0);
          const cartographic = new Cartographic(0.0, 0.0);
          await expectAsync(
            scene.sampleHeight(cartographic),
          ).toBeRejectedWithDeveloperError();
        });

        it("throws if scene camera is in CV", async function () {
          if (!scene.sampleHeightSupported) {
            return;
          }

          scene.morphToColumbusView(0.0);
          const cartographic = new Cartographic(0.0, 0.0);
          await expectAsync(
            scene.sampleHeight(cartographic),
          ).toBeRejectedWithDeveloperError();
        });

        it("throws if sampleHeight is not supported", async function () {
          spyOnProperty(scene.context, "depthTexture", "get").and.returnValue(
            false,
          );

          const cartographic = new Cartographic(0.0, 0.0);
          await expectAsync(
            scene.sampleHeight(cartographic),
          ).toBeRejectedWithDeveloperError();
        });
      });

      describe("clampToHeight", function () {
        it("clamps to tileset", async function () {
          if (!scene.clampToHeightSupported) {
            return;
          }

          const cartesian = Cartesian3.fromRadians(0.0, 0.0, 100000.0);
          await createTileset(batchedTilesetUrl);
          {
            const position = await scene.clampToHeight(cartesian);
            const minimumHeight = Cartesian3.fromRadians(0.0, 0.0).x;
            const maximumHeight = minimumHeight + 20.0; // Rough height of tile
            expect(position.x).toBeGreaterThan(minimumHeight);
            expect(position.x).toBeLessThan(maximumHeight);
            expect(position.y).toEqualEpsilon(0.0, CesiumMath.EPSILON5);
            expect(position.z).toEqualEpsilon(0.0, CesiumMath.EPSILON5);
          }
        });

        it("clamps to the globe", async function () {
          if (!scene.clampToHeightSupported) {
            return;
          }

          const cartesian = Cartesian3.fromRadians(0.0, 0.0, 100000.0);
          await createGlobe();
          {
            const position = await scene.clampToHeight(cartesian);
            expect(position).toBeDefined();
          }
        });

        it("clamps to primitive", async function () {
          if (!scene.clampToHeightSupported) {
            return;
          }

          createSmallRectangle(0.0);
          const cartesian = Cartesian3.fromRadians(0.0, 0.0, 100000.0);
          {
            const pickedPosition = await scene.clampToHeight(cartesian);
            const expectedCartesian = Cartesian3.fromRadians(0.0, 0.0);
            expect(pickedPosition).toEqualEpsilon(
              expectedCartesian,
              CesiumMath.EPSILON5,
            );
          }
        });

        it("clamps to top primitive", async function () {
          if (!scene.clampToHeightSupported) {
            return;
          }

          createSmallRectangle(0.0);
          createSmallRectangle(1.0);
          const cartesian = Cartesian3.fromRadians(0.0, 0.0, 100000.0);
          {
            const pickedPosition = await scene.clampToHeight(cartesian);
            const expectedCartesian = Cartesian3.fromRadians(0.0, 0.0, 1.0);
            expect(pickedPosition).toEqualEpsilon(
              expectedCartesian,
              CesiumMath.EPSILON5,
            );
          }
        });

        it("returns undefined if there was nothing to clamp to", async function () {
          if (!scene.clampToHeightSupported) {
            return;
          }

          createSmallRectangle(0.0);
          const cartesian = Cartesian3.fromRadians(1.0, 0.0, 100000.0);
          {
            const pickedPosition = await scene.clampToHeight(cartesian);
            expect(pickedPosition).toBeUndefined();
          }
        });

        it("excludes objects", async function () {
          if (!scene.clampToHeightSupported) {
            return;
          }

          createSmallRectangle(0.0);
          const rectangle2 = createSmallRectangle(1.0);
          const rectangle3 = createSmallRectangle(2.0);
          const cartesian = Cartesian3.fromRadians(0.0, 0.0, 100000.0);
          {
            const pickedPosition = await scene.clampToHeight(cartesian, [
              rectangle2,
              rectangle3,
            ]);
            const expectedCartesian = Cartesian3.fromRadians(0.0, 0.0);
            expect(pickedPosition).toEqualEpsilon(
              expectedCartesian,
              CesiumMath.EPSILON5,
            );
          }
        });

        it("excludes primitive that doesn't write depth", async function () {
          if (!scene.clampToHeightSupported) {
            return;
          }

          const rectangle = createSmallRectangle(0.0);
          const cartesian = Cartesian3.fromRadians(0.0, 0.0, 100.0);
          const collection = scene.primitives.add(
            new PointPrimitiveCollection(),
          );
          const point = collection.add({
            position: cartesian,
          });

          {
            const clampedCartesian = await scene.clampToHeight(cartesian);
            expect(clampedCartesian).toEqualEpsilon(
              cartesian,
              CesiumMath.EPSILON3,
            );
          }

          point.disableDepthTestDistance = Number.POSITIVE_INFINITY;
          {
            const clampedCartesian = await scene.clampToHeight(cartesian);
            expect(clampedCartesian).toEqualEpsilon(
              cartesian,
              CesiumMath.EPSILON3,
            );
          }

          rectangle.show = false;
          {
            const clampedCartesian = await scene.clampToHeight(cartesian);
            expect(clampedCartesian).toBeUndefined();
          }
        });

        it("changes width", async function () {
          if (!scene.clampToHeightSupported) {
            return;
          }

          const cartesian = Cartesian3.fromRadians(0.0, 0.0, 100.0);
          await createTileset(pointCloudTilesetUrl);
          {
            const clampedCartesian = await scene.clampToHeight(
              cartesian,
              [],
              0.1,
            );
            expect(clampedCartesian).toBeUndefined();
          }
          {
            const clampedCartesian = await scene.clampToHeight(
              cartesian,
              [],
              1.0,
            );
            expect(clampedCartesian).toBeDefined();
          }
        });

        it("throws if cartesian is undefined", async function () {
          if (!scene.clampToHeightSupported) {
            return;
          }

          await expectAsync(
            scene.clampToHeight(undefined),
          ).toBeRejectedWithDeveloperError();
        });

        it("throws if scene camera is in 2D", async function () {
          if (!scene.clampToHeightSupported) {
            return;
          }

          scene.morphTo2D(0.0);
          const cartesian = Cartesian3.fromRadians(0.0, 0.0, 100000.0);
          await expectAsync(
            scene.clampToHeight(cartesian),
          ).toBeRejectedWithDeveloperError();
        });

        it("throws if scene camera is in CV", async function () {
          if (!scene.clampToHeightSupported) {
            return;
          }

          scene.morphToColumbusView(0.0);
          const cartesian = Cartesian3.fromRadians(0.0, 0.0, 100000.0);
          await expectAsync(
            scene.clampToHeight(cartesian),
          ).toBeRejectedWithDeveloperError();
        });

        it("throws if clampToHeight is not supported", async function () {
          spyOnProperty(scene.context, "depthTexture", "get").and.returnValue(
            false,
          );

          const cartesian = Cartesian3.fromRadians(0.0, 0.0, 100000.0);
          await expectAsync(
            scene.clampToHeight(cartesian),
          ).toBeRejectedWithDeveloperError();
        });
      });

      async function renderUntilPickCompletes(promise) {
        let completed = false;
        const result = promise.then(
          (value) => {
            completed = true;
            return { value };
          },
          (error) => {
            completed = true;
            return { error };
          },
        );
        await pollToPromise(
          function () {
            if (!completed) {
              scene.renderForSpecs();
            }
            return completed;
          },
          { pollInterval: 16 },
        );
        const { value, error } = await result;
        if (error !== undefined) {
          throw error;
        }
        return value;
      }

      function pickFromRayMostDetailed(ray, objectsToExclude, width) {
        return renderUntilPickCompletes(
          scene.pickFromRayMostDetailed(ray, objectsToExclude, width),
        );
      }

      function drillPickFromRayMostDetailed(
        ray,
        limit,
        objectsToExclude,
        width,
      ) {
        return renderUntilPickCompletes(
          scene.drillPickFromRayMostDetailed(
            ray,
            limit,
            objectsToExclude,
            width,
          ),
        );
      }

      function sampleHeightMostDetailed(
        cartographics,
        objectsToExclude,
        width,
      ) {
        return renderUntilPickCompletes(
          scene.sampleHeightMostDetailed(
            cartographics,
            objectsToExclude,
            width,
          ),
        );
      }

      function clampToHeightMostDetailed(cartesians, objectsToExclude, width) {
        return renderUntilPickCompletes(
          scene.clampToHeightMostDetailed(cartesians, objectsToExclude, width),
        );
      }

      describe("pickFromRayMostDetailed", function () {
        it("picks a tileset", async function () {
          scene.camera.setView({ destination: offscreenRectangle });
          const tileset = await createTileset(batchedTilesetUrl);
          const result = await pickFromRayMostDetailed(primitiveRay);
          const primitive = result.object.primitive;
          const position = result.position;

          expect(primitive).toBe(tileset);

          if (scene.context.depthTexture) {
            const minimumHeight = Cartesian3.fromRadians(0.0, 0.0).x;
            const maximumHeight = minimumHeight + 20.0; // Rough height of tile
            expect(position.x).toBeGreaterThan(minimumHeight);
            expect(position.x).toBeLessThan(maximumHeight);
            expect(position.y).toEqualEpsilon(0.0, CesiumMath.EPSILON5);
            expect(position.z).toEqualEpsilon(0.0, CesiumMath.EPSILON5);
          }
        });

        it("excludes tileset in objectsToExclude list", async function () {
          scene.camera.setView({ destination: offscreenRectangle });
          const tileset = await createTileset(batchedTilesetUrl);
          const objectsToExclude = [tileset];
          const result = await pickFromRayMostDetailed(
            primitiveRay,
            objectsToExclude,
          );
          expect(result).toBeUndefined();
        });

        it("excludes tileset whose show is false", async function () {
          scene.camera.setView({ destination: offscreenRectangle });
          const tileset = await createTileset(batchedTilesetUrl);
          tileset.show = false;
          const result = await pickFromRayMostDetailed(primitiveRay);
          expect(result).toBeUndefined();
        });

        it("picks a primitive", async function () {
          const rectangle = createSmallRectangle(0.0);
          scene.camera.setView({ destination: offscreenRectangle });
          const result = await pickFromRayMostDetailed(primitiveRay);
          const primitive = result.object.primitive;
          const position = result.position;

          expect(primitive).toBe(rectangle);

          if (scene.context.depthTexture) {
            const expectedPosition = Cartesian3.fromRadians(0.0, 0.0);
            expect(position).toEqualEpsilon(
              expectedPosition,
              CesiumMath.EPSILON5,
            );
          }
        });

        it("returns undefined if no primitives are picked", async function () {
          createLargeRectangle(0.0);
          scene.camera.setView({ destination: offscreenRectangle });
          const result = await pickFromRayMostDetailed(offscreenRay);
          expect(result).toBeUndefined();
        });

        it("picks the top primitive", async function () {
          createLargeRectangle(0.0);
          const rectangle2 = createLargeRectangle(1.0);
          scene.camera.setView({ destination: offscreenRectangle });
          const result = await pickFromRayMostDetailed(primitiveRay);
          expect(result.object.primitive).toBe(rectangle2);
        });

        it("excludes objects", async function () {
          const rectangle1 = createLargeRectangle(0.0);
          const rectangle2 = createLargeRectangle(1.0);
          const rectangle3 = createLargeRectangle(2.0);
          const rectangle4 = createLargeRectangle(3.0);
          rectangle4.show = false;

          scene.camera.setView({ destination: offscreenRectangle });
          const result1 = await pickFromRayMostDetailed(primitiveRay, [
            rectangle2,
            rectangle3,
            rectangle4,
          ]);
          expect(result1.object.primitive).toBe(rectangle1);
          const result2 = await pickFromRayMostDetailed(primitiveRay);
          expect(result2.object.primitive).toBe(rectangle3);
        });

        it("picks primitive that doesn't write depth", async function () {
          const collection = scene.primitives.add(
            new PointPrimitiveCollection(),
          );
          const point = collection.add({
            position: Cartographic.fromRadians(0.0, 0.0, 100.0),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          });

          scene.camera.setView({ destination: offscreenRectangle });
          const result = await pickFromRayMostDetailed(primitiveRay, [], 0.01);
          expect(result.object.primitive).toBe(point);
          expect(result.position).toBeUndefined();
        });

        it("changes width", async function () {
          await createTileset(pointCloudTilesetUrl);
          const result1 = await pickFromRayMostDetailed(primitiveRay, [], 0.1);
          expect(result1).toBeUndefined();
          const result2 = await pickFromRayMostDetailed(primitiveRay, [], 1.0);
          expect(result2).toBeDefined();
        });

        it("throws if ray is undefined", function () {
          expect(function () {
            scene.pickFromRayMostDetailed(undefined);
          }).toThrowDeveloperError();
        });

        it("throws if scene camera is in 2D", function () {
          scene.morphTo2D(0.0);
          expect(function () {
            scene.pickFromRayMostDetailed(undefined);
          }).toThrowDeveloperError();
        });

        it("throws if scene camera is in CV", function () {
          scene.morphToColumbusView(0.0);
          expect(function () {
            scene.pickFromRayMostDetailed(undefined);
          }).toThrowDeveloperError();
        });
      });

      describe("drillPickFromRayMostDetailed", function () {
        it("drill picks a primitive", async function () {
          const rectangle = createSmallRectangle(0.0);
          scene.camera.setView({ destination: offscreenRectangle });
          const results = await drillPickFromRayMostDetailed(primitiveRay);
          expect(results.length).toBe(1);

          const primitive = results[0].object.primitive;
          const position = results[0].position;

          expect(primitive).toBe(rectangle);

          if (scene.context.depthTexture) {
            const expectedPosition = Cartesian3.fromRadians(0.0, 0.0);
            expect(position).toEqualEpsilon(
              expectedPosition,
              CesiumMath.EPSILON5,
            );
          } else {
            expect(position).toBeUndefined();
          }
        });

        it("drill picks multiple primitives", async function () {
          const rectangle1 = createSmallRectangle(0.0);
          const rectangle2 = createSmallRectangle(1.0);
          scene.camera.setView({ destination: offscreenRectangle });
          const results = await drillPickFromRayMostDetailed(primitiveRay);
          expect(results.length).toBe(2);

          // rectangle2 is picked before rectangle1
          expect(results[0].object.primitive).toBe(rectangle2);
          expect(results[1].object.primitive).toBe(rectangle1);

          if (scene.context.depthTexture) {
            const rectangleCenter1 = Cartesian3.fromRadians(0.0, 0.0, 0.0);
            const rectangleCenter2 = Cartesian3.fromRadians(0.0, 0.0, 1.0);
            expect(results[0].position).toEqualEpsilon(
              rectangleCenter2,
              CesiumMath.EPSILON5,
            );
            expect(results[1].position).toEqualEpsilon(
              rectangleCenter1,
              CesiumMath.EPSILON5,
            );
          } else {
            expect(results[0].position).toBeUndefined();
            expect(results[1].position).toBeUndefined();
          }
        });

        it("does not drill pick when show is false", async function () {
          const rectangle1 = createLargeRectangle(0.0);
          const rectangle2 = createLargeRectangle(1.0);
          rectangle2.show = false;
          scene.camera.setView({ destination: offscreenRectangle });
          const results = await drillPickFromRayMostDetailed(primitiveRay);
          expect(results.length).toEqual(1);
          expect(results[0].object.primitive).toEqual(rectangle1);
        });

        it("does not drill pick when alpha is zero", async function () {
          const rectangle1 = createLargeRectangle(0.0);
          const rectangle2 = createLargeRectangle(1.0);
          rectangle2.appearance.material.uniforms.color.alpha = 0.0;
          scene.camera.setView({ destination: offscreenRectangle });
          const results = await drillPickFromRayMostDetailed(primitiveRay);
          expect(results.length).toEqual(1);
          expect(results[0].object.primitive).toEqual(rectangle1);
        });

        it("returns empty array if no primitives are picked", async function () {
          createLargeRectangle(0.0);
          createLargeRectangle(1.0);
          scene.camera.setView({ destination: offscreenRectangle });
          const results = await drillPickFromRayMostDetailed(offscreenRay);
          expect(results.length).toEqual(0);
        });

        it("can drill pick batched Primitives with show attribute", async function () {
          const geometry = new RectangleGeometry({
            rectangle: Rectangle.fromDegrees(-50.0, -50.0, 50.0, 50.0),
            granularity: CesiumMath.toRadians(20.0),
            vertexFormat: EllipsoidSurfaceAppearance.VERTEX_FORMAT,
            height: 0.0,
          });

          const geometryWithHeight = new RectangleGeometry({
            rectangle: Rectangle.fromDegrees(-50.0, -50.0, 50.0, 50.0),
            granularity: CesiumMath.toRadians(20.0),
            vertexFormat: EllipsoidSurfaceAppearance.VERTEX_FORMAT,
            height: 1.0,
          });

          const instance1 = new GeometryInstance({
            id: 1,
            geometry: geometry,
            attributes: {
              show: new ShowGeometryInstanceAttribute(true),
            },
          });

          const instance2 = new GeometryInstance({
            id: 2,
            geometry: geometry,
            attributes: {
              show: new ShowGeometryInstanceAttribute(false),
            },
          });

          const instance3 = new GeometryInstance({
            id: 3,
            geometry: geometryWithHeight,
            attributes: {
              show: new ShowGeometryInstanceAttribute(true),
            },
          });

          const primitive = primitives.add(
            new Primitive({
              geometryInstances: [instance1, instance2, instance3],
              asynchronous: false,
              appearance: new EllipsoidSurfaceAppearance(),
            }),
          );

          scene.camera.setView({ destination: offscreenRectangle });
          const results = await drillPickFromRayMostDetailed(primitiveRay);
          expect(results.length).toEqual(2);
          expect(results[0].object.primitive).toEqual(primitive);
          expect(results[0].object.id).toEqual(3);
          expect(results[1].object.primitive).toEqual(primitive);
          expect(results[1].object.id).toEqual(1);
        });

        it("can drill pick without ID", async function () {
          const geometry = new RectangleGeometry({
            rectangle: Rectangle.fromDegrees(-50.0, -50.0, 50.0, 50.0),
            granularity: CesiumMath.toRadians(20.0),
            vertexFormat: EllipsoidSurfaceAppearance.VERTEX_FORMAT,
          });

          const instance1 = new GeometryInstance({
            geometry: geometry,
            attributes: {
              show: new ShowGeometryInstanceAttribute(true),
            },
          });

          const instance2 = new GeometryInstance({
            geometry: geometry,
            attributes: {
              show: new ShowGeometryInstanceAttribute(true),
            },
          });

          const primitive = primitives.add(
            new Primitive({
              geometryInstances: [instance1, instance2],
              asynchronous: false,
              appearance: new EllipsoidSurfaceAppearance(),
            }),
          );

          scene.camera.setView({ destination: offscreenRectangle });
          const results = await drillPickFromRayMostDetailed(primitiveRay);
          expect(results.length).toEqual(1);
          expect(results[0].object.primitive).toEqual(primitive);
        });

        it("can drill pick batched Primitives without show attribute", async function () {
          const geometry = new RectangleGeometry({
            rectangle: Rectangle.fromDegrees(-50.0, -50.0, 50.0, 50.0),
            granularity: CesiumMath.toRadians(20.0),
            vertexFormat: EllipsoidSurfaceAppearance.VERTEX_FORMAT,
            height: 0.0,
          });

          const geometryWithHeight = new RectangleGeometry({
            rectangle: Rectangle.fromDegrees(-50.0, -50.0, 50.0, 50.0),
            granularity: CesiumMath.toRadians(20.0),
            vertexFormat: EllipsoidSurfaceAppearance.VERTEX_FORMAT,
            height: 1.0,
          });

          const instance1 = new GeometryInstance({
            id: 1,
            geometry: geometry,
          });

          const instance2 = new GeometryInstance({
            id: 2,
            geometry: geometry,
          });

          const instance3 = new GeometryInstance({
            id: 3,
            geometry: geometryWithHeight,
          });

          const primitive = primitives.add(
            new Primitive({
              geometryInstances: [instance1, instance2, instance3],
              asynchronous: false,
              appearance: new EllipsoidSurfaceAppearance(),
            }),
          );

          scene.camera.setView({ destination: offscreenRectangle });
          const results = await drillPickFromRayMostDetailed(primitiveRay);
          expect(results.length).toEqual(1);
          expect(results[0].object.primitive).toEqual(primitive);
          expect(results[0].object.id).toEqual(3);
        });

        it("stops drill picking when the limit is reached.", async function () {
          createLargeRectangle(0.0);
          const rectangle2 = createLargeRectangle(1.0);
          const rectangle3 = createLargeRectangle(2.0);
          const rectangle4 = createLargeRectangle(3.0);

          scene.camera.setView({ destination: offscreenRectangle });
          const results = await drillPickFromRayMostDetailed(primitiveRay, 3);
          expect(results.length).toEqual(3);
          expect(results[0].object.primitive).toEqual(rectangle4);
          expect(results[1].object.primitive).toEqual(rectangle3);
          expect(results[2].object.primitive).toEqual(rectangle2);
        });

        it("excludes objects", async function () {
          createLargeRectangle(0.0);
          const rectangle2 = createLargeRectangle(1.0);
          const rectangle3 = createLargeRectangle(2.0);
          const rectangle4 = createLargeRectangle(3.0);
          const rectangle5 = createLargeRectangle(4.0);
          scene.camera.setView({ destination: offscreenRectangle });
          const results = await drillPickFromRayMostDetailed(primitiveRay, 2, [
            rectangle5,
            rectangle3,
          ]);
          expect(results.length).toBe(2);
          expect(results[0].object.primitive).toBe(rectangle4);
          expect(results[1].object.primitive).toBe(rectangle2);
        });

        it("changes width", async function () {
          await createTileset(pointCloudTilesetUrl);
          const result1 = await drillPickFromRayMostDetailed(
            primitiveRay,
            1,
            [],
            0.1,
          );
          expect(result1.length).toBe(0);
          const result2 = await drillPickFromRayMostDetailed(
            primitiveRay,
            1,
            [],
            1.0,
          );
          expect(result2.length).toBe(1);
        });

        it("throws if ray is undefined", function () {
          expect(function () {
            scene.drillPickFromRayMostDetailed(undefined);
          }).toThrowDeveloperError();
        });

        it("throws if scene camera is in 2D", function () {
          scene.morphTo2D(0.0);
          expect(function () {
            scene.drillPickFromRayMostDetailed(primitiveRay);
          }).toThrowDeveloperError();
        });

        it("throws if scene camera is in CV", function () {
          scene.morphToColumbusView(0.0);
          expect(function () {
            scene.drillPickFromRayMostDetailed(primitiveRay);
          }).toThrowDeveloperError();
        });
      });

      describe("sampleHeightMostDetailed", function () {
        it("samples height from tileset", async function () {
          if (!scene.sampleHeightSupported) {
            return;
          }

          const cartographics = [new Cartographic(0.0, 0.0)];
          await createTileset(batchedTilesetUrl);
          const updatedCartographics =
            await sampleHeightMostDetailed(cartographics);
          const height = updatedCartographics[0].height;
          expect(height).toBeGreaterThan(0.0);
          expect(height).toBeLessThan(20.0); // Rough height of tile
        });

        it("samples height from the globe", async function () {
          if (!scene.sampleHeightSupported) {
            return;
          }

          const cartographics = [
            new Cartographic(0.0, 0.0),
            new Cartographic(0.0001, 0.0001),
            new Cartographic(0.0002, 0.0002),
          ];
          const clonedCartographics = [
            new Cartographic(0.0, 0.0),
            new Cartographic(0.0001, 0.0001),
            new Cartographic(0.0002, 0.0002),
          ];
          await createGlobe();
          const updatedCartographics =
            await sampleHeightMostDetailed(cartographics);
          expect(updatedCartographics).toBe(cartographics);
          expect(updatedCartographics.length).toBe(3);
          let previousHeight;
          for (let i = 0; i < 3; ++i) {
            const longitude = updatedCartographics[i].longitude;
            const latitude = updatedCartographics[i].latitude;
            const height = updatedCartographics[i].height;
            expect(longitude).toBe(clonedCartographics[i].longitude);
            expect(latitude).toBe(clonedCartographics[i].latitude);
            expect(height).toBeDefined();
            expect(height).not.toBe(previousHeight);
            previousHeight = height;
          }
        });

        it("does not sample offscreen globe tiles", async function () {
          if (!scene.sampleHeightSupported) {
            return;
          }

          const cartographics = [new Cartographic(0.0, 0.0)];
          scene.camera.setView({ destination: offscreenRectangle });
          await createGlobe();
          const updatedCartographics =
            await sampleHeightMostDetailed(cartographics);
          expect(updatedCartographics[0].height).toBeUndefined();
        });

        it("samples height from multiple primitives", async function () {
          if (!scene.sampleHeightSupported) {
            return;
          }

          createRectangle(0.0, smallRectangle);
          createRectangle(0.0, offscreenRectangle);

          const cartographics = [
            Rectangle.center(smallRectangle),
            Rectangle.center(offscreenRectangle),
            new Cartographic(-2.0, -2.0),
          ];
          scene.camera.setView({ destination: offscreenRectangle });
          const updatedCartographics =
            await sampleHeightMostDetailed(cartographics);
          expect(updatedCartographics[0].height).toBeDefined();
          expect(updatedCartographics[1].height).toBeDefined();
          expect(updatedCartographics[2].height).toBeUndefined(); // No primitive occupies this space
        });

        it("samples multiple heights from primitive", async function () {
          if (!scene.sampleHeightSupported) {
            return;
          }

          createSmallRectangle(0.0);
          const cartographics = [
            new Cartographic(0.0, 0.0),
            new Cartographic(-0.000001, -0.000001),
            new Cartographic(0.0000005, 0.0000005),
          ];
          scene.camera.setView({ destination: offscreenRectangle });
          const updatedCartographics =
            await sampleHeightMostDetailed(cartographics);
          let previousHeight;
          for (let i = 0; i < 3; ++i) {
            const height = updatedCartographics[i].height;
            expect(height).toEqualEpsilon(0.0, CesiumMath.EPSILON3);
            expect(height).not.toBe(previousHeight);
            previousHeight = height;
          }
        });

        it("samples height from the top primitive", async function () {
          if (!scene.sampleHeightSupported) {
            return;
          }
          createSmallRectangle(0.0);
          createSmallRectangle(1.0);
          const cartographics = [new Cartographic(0.0, 0.0)];
          scene.camera.setView({ destination: offscreenRectangle });
          const updatedCartographics =
            await sampleHeightMostDetailed(cartographics);
          expect(updatedCartographics[0].height).toEqualEpsilon(
            1.0,
            CesiumMath.EPSILON3,
          );
        });

        it("excludes objects", async function () {
          if (!scene.sampleHeightSupported) {
            return;
          }

          const rectangle1 = createRectangle(0.0, smallRectangle);
          createRectangle(0.0, offscreenRectangle);
          const rectangle3 = createRectangle(1.0, offscreenRectangle);

          const cartographics = [
            Rectangle.center(smallRectangle),
            Rectangle.center(offscreenRectangle),
            new Cartographic(-2.0, -2.0),
          ];
          scene.camera.setView({ destination: offscreenRectangle });
          const updatedCartographics = await sampleHeightMostDetailed(
            cartographics,
            [rectangle1, rectangle3],
          );
          expect(updatedCartographics[0].height).toBeUndefined(); // This rectangle was excluded
          // Offscreen depth interpolation can differ by more than one centimeter.
          expect(updatedCartographics[1].height).toEqualEpsilon(0.0, 0.02);
          expect(updatedCartographics[2].height).toBeUndefined(); // No primitive occupies this space
        });

        it("excludes primitive that doesn't write depth", async function () {
          if (!scene.sampleHeightSupported) {
            return;
          }

          const rectangle = createSmallRectangle(0.0);

          const height = 100.0;
          const cartographics = [new Cartographic(0.0, 0.0, height)];
          const collection = scene.primitives.add(
            new PointPrimitiveCollection(),
          );
          const point = collection.add({
            position: Cartographic.toCartesian(cartographics[0]),
          });

          scene.camera.setView({ destination: offscreenRectangle });
          let updatedCartographics =
            await sampleHeightMostDetailed(cartographics);
          expect(updatedCartographics[0].height).toEqualEpsilon(
            height,
            CesiumMath.EPSILON3,
          );
          point.disableDepthTestDistance = Number.POSITIVE_INFINITY;
          updatedCartographics = await sampleHeightMostDetailed(cartographics);
          expect(updatedCartographics[0].height).toEqualEpsilon(
            0.0,
            CesiumMath.EPSILON3,
          );
          rectangle.show = false;
          updatedCartographics = await sampleHeightMostDetailed(cartographics);
          expect(updatedCartographics[0].height).toBeUndefined();
        });

        it("changes width", async function () {
          if (!scene.sampleHeightSupported) {
            return;
          }

          const cartographics1 = [new Cartographic(0.0, 0.0)];
          const cartographics2 = [new Cartographic(0.0, 0.0)];
          await createTileset(pointCloudTilesetUrl);
          const updatedCartographics1 = await sampleHeightMostDetailed(
            cartographics1,
            [],
            0.1,
          );
          expect(updatedCartographics1[0].height).toBeUndefined();
          const updatedCartographics2 = await sampleHeightMostDetailed(
            cartographics2,
            [],
            1.0,
          );
          expect(updatedCartographics2[0].height).toBeDefined();
        });

        it("handles empty array", async function () {
          if (!scene.sampleHeightSupported) {
            return;
          }

          const cartographics = [];
          const updatedCartographics =
            await sampleHeightMostDetailed(cartographics);
          expect(updatedCartographics.length).toBe(0);
        });

        it("throws if positions is undefined", function () {
          if (!scene.sampleHeightSupported) {
            return;
          }

          expect(function () {
            scene.sampleHeightMostDetailed(undefined);
          }).toThrowDeveloperError();
        });

        it("throws if scene camera is in 2D", function () {
          if (!scene.sampleHeightSupported) {
            return;
          }

          scene.morphTo2D(0.0);
          const cartographics = [new Cartographic(0.0, 0.0)];
          expect(function () {
            scene.sampleHeightMostDetailed(cartographics);
          }).toThrowDeveloperError();
        });

        it("throws if scene camera is in CV", function () {
          if (!scene.sampleHeightSupported) {
            return;
          }

          scene.morphToColumbusView(0.0);
          const cartographics = [new Cartographic(0.0, 0.0)];
          expect(function () {
            scene.sampleHeightMostDetailed(cartographics);
          }).toThrowDeveloperError();
        });

        it("throws if sampleHeight is not supported", function () {
          spyOnProperty(scene.context, "depthTexture", "get").and.returnValue(
            false,
          );

          const cartographics = [new Cartographic(0.0, 0.0)];
          expect(function () {
            scene.sampleHeightMostDetailed(cartographics);
          }).toThrowDeveloperError();
        });
      });

      describe("clampToHeightMostDetailed", function () {
        it("clamps to tileset", async function () {
          if (!scene.clampToHeightSupported) {
            return;
          }

          const cartesians = [Cartesian3.fromRadians(0.0, 0.0, 100000.0)];
          await createTileset(batchedTilesetUrl);
          const updatedCartesians = await clampToHeightMostDetailed(cartesians);
          const minimumHeight = Cartesian3.fromRadians(0.0, 0.0).x;
          const maximumHeight = minimumHeight + 20.0; // Rough height of tile
          const position = updatedCartesians[0];
          expect(position.x).toBeGreaterThan(minimumHeight);
          expect(position.x).toBeLessThan(maximumHeight);
          expect(position.y).toEqualEpsilon(0.0, CesiumMath.EPSILON5);
          expect(position.z).toEqualEpsilon(0.0, CesiumMath.EPSILON5);
        });

        it("clamps to the globe", async function () {
          if (!scene.clampToHeightSupported) {
            return;
          }

          const cartesians = [
            Cartesian3.fromRadians(0.0, 0.0, 100000.0),
            Cartesian3.fromRadians(0.0001, 0.0001, 100000.0),
            Cartesian3.fromRadians(0.0002, 0.0002, 100000.0),
          ];
          const clonedCartesians = [
            Cartesian3.fromRadians(0.0, 0.0, 100000.0),
            Cartesian3.fromRadians(0.0001, 0.0001, 100000.0),
            Cartesian3.fromRadians(0.0002, 0.0002, 100000.0),
          ];
          await createGlobe();
          const updatedCartesians = await clampToHeightMostDetailed(cartesians);
          expect(updatedCartesians).toBe(cartesians);
          expect(updatedCartesians.length).toBe(3);
          let previousCartesian;
          for (let i = 0; i < 3; ++i) {
            expect(updatedCartesians[i]).not.toEqual(clonedCartesians[i]);
            expect(updatedCartesians[i]).not.toEqual(previousCartesian);
            previousCartesian = updatedCartesians[i];
          }
        });

        it("does not clamp to offscreen globe tiles", async function () {
          if (!scene.clampToHeightSupported) {
            return;
          }

          const cartesians = [Cartesian3.fromRadians(0.0, 0.0, 100000.0)];
          scene.camera.setView({ destination: offscreenRectangle });
          await createGlobe();
          const updatedCartesians = await clampToHeightMostDetailed(cartesians);
          expect(updatedCartesians[0]).toBeUndefined();
        });

        it("clamps to multiple primitives", async function () {
          if (!scene.clampToHeightSupported) {
            return;
          }

          createRectangle(0.0, smallRectangle);
          createRectangle(0.0, offscreenRectangle);

          const cartesians = [
            Cartographic.toCartesian(Rectangle.center(smallRectangle)),
            Cartographic.toCartesian(Rectangle.center(offscreenRectangle)),
            Cartesian3.fromRadians(-2.0, -2.0),
          ];
          scene.camera.setView({ destination: offscreenRectangle });
          const updatedCartesians = await clampToHeightMostDetailed(cartesians);
          expect(updatedCartesians[0]).toBeDefined();
          expect(updatedCartesians[1]).toBeDefined();
          expect(updatedCartesians[2]).toBeUndefined(); // No primitive occupies this space
        });

        it("clamps to primitive", async function () {
          if (!scene.clampToHeightSupported) {
            return;
          }

          createSmallRectangle(0.0);
          const cartesians = [
            Cartesian3.fromRadians(0.0, 0.0, 100000.0),
            Cartesian3.fromRadians(-0.000001, -0.000001, 100000.0),
            Cartesian3.fromRadians(0.0000005, 0.0000005, 100000.0),
          ];
          const expectedCartesians = [
            Cartesian3.fromRadians(0.0, 0.0, 0.0),
            Cartesian3.fromRadians(-0.000001, -0.000001, 0.0),
            Cartesian3.fromRadians(0.0000005, 0.0000005, 0.0),
          ];
          scene.camera.setView({ destination: offscreenRectangle });
          const updatedCartesians = await clampToHeightMostDetailed(cartesians);
          let previousCartesian;
          for (let i = 0; i < 3; ++i) {
            expect(updatedCartesians[i]).toEqualEpsilon(
              expectedCartesians[i],
              CesiumMath.EPSILON5,
            );
            expect(updatedCartesians[i]).not.toEqual(previousCartesian);
            previousCartesian = updatedCartesians[i];
          }
        });

        it("clamps to top primitive", async function () {
          if (!scene.clampToHeightSupported) {
            return;
          }
          createSmallRectangle(0.0);
          createSmallRectangle(1.0);
          const cartesians = [Cartesian3.fromRadians(0.0, 0.0)];
          scene.camera.setView({ destination: offscreenRectangle });
          const updatedCartesians = await clampToHeightMostDetailed(cartesians);
          const expectedCartesian = Cartesian3.fromRadians(0.0, 0.0, 1.0);
          expect(updatedCartesians[0]).toEqualEpsilon(
            expectedCartesian,
            CesiumMath.EPSILON5,
          );
        });

        it("excludes objects", async function () {
          if (!scene.clampToHeightSupported) {
            return;
          }

          const rectangle1 = createRectangle(0.0, smallRectangle);
          createRectangle(0.0, offscreenRectangle);
          const rectangle3 = createRectangle(1.0, offscreenRectangle);

          const cartesians = [
            Cartographic.toCartesian(Rectangle.center(smallRectangle)),
            Cartographic.toCartesian(Rectangle.center(offscreenRectangle)),
            Cartesian3.fromRadians(-2.0, -2.0),
          ];
          scene.camera.setView({ destination: offscreenRectangle });
          const updatedCartesians = await clampToHeightMostDetailed(
            cartesians,
            [rectangle1, rectangle3],
          );
          const expectedCartesian = Cartographic.toCartesian(
            Rectangle.center(offscreenRectangle),
          );
          expect(updatedCartesians[0]).toBeUndefined(); // This rectangle was excluded
          expect(updatedCartesians[1]).toEqualEpsilon(
            expectedCartesian,
            CesiumMath.EPSILON2,
          );
          expect(updatedCartesians[2]).toBeUndefined(); // No primitive occupies this space
        });

        it("excludes primitive that doesn't write depth", async function () {
          if (!scene.clampToHeightSupported) {
            return;
          }

          const rectangle = createSmallRectangle(0.0);

          const height = 100.0;
          const cartesian = Cartesian3.fromRadians(0.0, 0.0, height);
          const cartesians1 = [Cartesian3.clone(cartesian)];
          const cartesians2 = [Cartesian3.clone(cartesian)];
          const cartesians3 = [Cartesian3.clone(cartesian)];
          const collection = scene.primitives.add(
            new PointPrimitiveCollection(),
          );
          const point = collection.add({
            position: cartesian,
          });

          scene.camera.setView({ destination: offscreenRectangle });
          let updatedCartesians = await clampToHeightMostDetailed(cartesians1);
          expect(updatedCartesians[0]).toEqualEpsilon(
            cartesian,
            CesiumMath.EPSILON3,
          );
          point.disableDepthTestDistance = Number.POSITIVE_INFINITY;
          updatedCartesians = await clampToHeightMostDetailed(cartesians2);
          expect(updatedCartesians[0]).toEqualEpsilon(
            cartesian,
            CesiumMath.EPSILON3,
          );
          rectangle.show = false;
          updatedCartesians = await clampToHeightMostDetailed(cartesians3);
          expect(updatedCartesians[0]).toBeUndefined();
        });

        it("changes width", async function () {
          if (!scene.clampToHeightSupported) {
            return;
          }

          const cartesian = Cartesian3.fromRadians(0.0, 0.0, 100.0);
          const cartesians1 = [Cartesian3.clone(cartesian)];
          const cartesians2 = [Cartesian3.clone(cartesian)];
          await createTileset(pointCloudTilesetUrl);
          const clampedCartesians1 = await clampToHeightMostDetailed(
            cartesians1,
            [],
            0.1,
          );
          expect(clampedCartesians1[0]).toBeUndefined();
          const clampedCartesians2 = await clampToHeightMostDetailed(
            cartesians2,
            [],
            1.0,
          );
          expect(clampedCartesians2[0]).toBeDefined();
        });

        it("handles empty array", async function () {
          if (!scene.clampToHeightSupported) {
            return;
          }

          const cartesians = [];
          const updatedCartesians = await clampToHeightMostDetailed(cartesians);
          expect(updatedCartesians.length).toBe(0);
        });

        it("throws if cartesians is undefined", function () {
          if (!scene.clampToHeightSupported) {
            return;
          }

          expect(function () {
            scene.clampToHeightMostDetailed(undefined);
          }).toThrowDeveloperError();
        });

        it("throws if scene camera is in 2D", function () {
          if (!scene.clampToHeightSupported) {
            return;
          }

          scene.morphTo2D(0.0);
          const cartesians = [Cartesian3.fromRadians(0.0, 0.0)];
          expect(function () {
            scene.clampToHeightMostDetailed(cartesians);
          }).toThrowDeveloperError();
        });

        it("throws if scene camera is in CV", function () {
          if (!scene.clampToHeightSupported) {
            return;
          }

          scene.morphToColumbusView(0.0);
          const cartesians = [Cartesian3.fromRadians(0.0, 0.0)];
          expect(function () {
            scene.clampToHeightMostDetailed(cartesians);
          }).toThrowDeveloperError();
        });

        it("throws if clampToHeight is not supported", function () {
          spyOnProperty(scene.context, "depthTexture", "get").and.returnValue(
            false,
          );

          const cartesians = [Cartesian3.fromRadians(0.0, 0.0)];
          expect(function () {
            scene.clampToHeightMostDetailed(cartesians);
          }).toThrowDeveloperError();
        });
      });

      it("calls multiple picking functions within the same frame", async function () {
        if (!scene.clampToHeightSupported || !scene.pickPositionSupported) {
          return;
        }

        createSmallRectangle(0.0);
        const offscreenRectanglePrimitive = createRectangle(
          0.0,
          offscreenRectangle,
        );
        offscreenRectanglePrimitive.appearance.material.uniforms.color =
          new Color(1.0, 0.0, 0.0, 1.0);

        scene.camera.setView({ destination: offscreenRectangle });

        // Call render. Lays down depth for the pickPosition call
        scene.renderForSpecs();

        const cartographic = Cartographic.fromRadians(0.0, 0.0, 100000.0);
        const cartesian = Cartographic.toCartesian(cartographic);
        const cartesians = [Cartesian3.clone(cartesian)];
        const cartographics = [cartographic];

        // Call clampToHeight
        {
          const pickedPosition = await scene.clampToHeight(cartesian);
          const expectedCartesian = Cartesian3.fromRadians(0.0, 0.0);
          expect(pickedPosition).toEqualEpsilon(
            expectedCartesian,
            CesiumMath.EPSILON5,
          );
        }

        // Call pickPosition
        {
          const cartesian = await scene.pickPosition(
            new Cartesian2(
              scene.canvas.clientWidth / 2,
              scene.canvas.clientHeight / 2,
            ),
          );
          const expectedCartesian = Cartographic.toCartesian(
            Rectangle.center(offscreenRectangle),
          );
          expect(cartesian).toEqualEpsilon(
            expectedCartesian,
            CesiumMath.EPSILON5,
          );
        }

        // Call clampToHeight again
        {
          const pickedPosition = await scene.clampToHeight(cartesian);
          const expectedCartesian = Cartesian3.fromRadians(0.0, 0.0);
          expect(pickedPosition).toEqualEpsilon(
            expectedCartesian,
            CesiumMath.EPSILON5,
          );
        }

        // Call pick
        expect((await scene.pickForSpecs())?.primitive).toBe(
          offscreenRectanglePrimitive,
        );

        // Call clampToHeight again
        {
          const pickedPosition = await scene.clampToHeight(cartesian);
          const expectedCartesian = Cartesian3.fromRadians(0.0, 0.0);
          expect(pickedPosition).toEqualEpsilon(
            expectedCartesian,
            CesiumMath.EPSILON5,
          );
        }

        // Call pickPosition on translucent primitive and returns undefined
        offscreenRectanglePrimitive.appearance.material.uniforms.color =
          new Color(1.0, 0.0, 0.0, 0.5);
        scene.renderForSpecs();
        {
          const cartesian = await scene.pickPosition(
            new Cartesian2(
              scene.canvas.clientWidth / 2,
              scene.canvas.clientHeight / 2,
            ),
          );
          expect(cartesian).toBeUndefined();
        }

        // Call clampToHeight again
        {
          const pickedPosition = await scene.clampToHeight(cartesian);
          const expectedCartesian = Cartesian3.fromRadians(0.0, 0.0);
          expect(pickedPosition).toEqualEpsilon(
            expectedCartesian,
            CesiumMath.EPSILON5,
          );
        }

        // Call pickPosition on translucent primitive with pickTranslucentDepth
        scene.pickTranslucentDepth = true;
        scene.renderForSpecs();
        {
          const cartesian = await scene.pickPosition(
            new Cartesian2(
              scene.canvas.clientWidth / 2,
              scene.canvas.clientHeight / 2,
            ),
          );
          const expectedCartesian = Cartographic.toCartesian(
            Rectangle.center(offscreenRectangle),
          );
          expect(cartesian).toEqualEpsilon(
            expectedCartesian,
            CesiumMath.EPSILON5,
          );
        }

        // Mix immediate and most-detailed requests.
        const mostDetailed = renderUntilPickCompletes(
          Promise.all([
            scene.clampToHeightMostDetailed(cartesians),
            scene.sampleHeightMostDetailed(cartographics),
          ]),
        );

        // Call clampToHeight again
        {
          const pickedPosition = await scene.clampToHeight(cartesian);
          const expectedCartesian = Cartesian3.fromRadians(0.0, 0.0);
          expect(pickedPosition).toEqualEpsilon(
            expectedCartesian,
            CesiumMath.EPSILON5,
          );
        }

        const [clamped, sampled] = await mostDetailed;
        expect(clamped[0]).toBeDefined();
        expect(sampled[0].height).toBeDefined();
      });
    }
  },
  "WebGPU",
);
