import {
  BoundingSphere,
  BoxGeometry,
  Cartesian2,
  Cartesian3,
  Cartesian4,
  Color,
  ColorGeometryInstanceAttribute,
  ComponentDatatype,
  CylinderGeometry,
  DistanceDisplayConditionGeometryInstanceAttribute,
  Ellipsoid,
  FixedFrameTransforms,
  Geometry,
  GeometryAttribute,
  GeometryInstance,
  GeometryInstanceAttribute,
  GeometryOffsetAttribute,
  HeadingPitchRange,
  Math as CesiumMath,
  Matrix4,
  PerspectiveFrustum,
  PolygonGeometry,
  PrimitiveType,
  Rectangle,
  RectangleGeometry,
  ShowGeometryInstanceAttribute,
  defined,
} from "@cesium/core";
import {
  Camera,
  MaterialAppearance,
  PerInstanceColorAppearance,
  Primitive,
  SceneMode,
} from "../../index.js";
import OffsetGeometryInstanceAttribute from "../../Source/Core/OffsetGeometryInstanceAttribute.js";
import BadGeometry from "../../../../Specs/BadGeometry.js";
import { createWebGPUContext } from "../../../../Specs/createContext.js";
import createFrameState from "../../../../Specs/createFrameState.js";
import { createWebGPUScene } from "../../../../Specs/createScene.js";
import {
  expectWebGPUPixels,
  readWebGPUScenePixels,
} from "../../../../Specs/webgpu.js";
import pollToPromise from "../../../../Specs/pollToPromise.js";

describe(
  "Scene/Primitive",
  function () {
    let scene;
    let context;

    let frameStateContext;
    let frameState;

    let ellipsoid;

    let rectangle1;
    let rectangle2;

    let rectangleInstance1;
    let rectangleInstance2;

    let primitive;

    beforeAll(async function () {
      scene = await createWebGPUScene();
      scene.primitives.destroyPrimitives = false;
      context = scene.context;
      ellipsoid = Ellipsoid.WGS84;

      frameStateContext = await createWebGPUContext();
    });

    afterAll(function () {
      scene.destroyForSpecs();
      frameStateContext.destroyForSpecs();
    });

    beforeEach(function () {
      scene.morphTo3D(0);

      const camera = scene.camera;
      camera.frustum = new PerspectiveFrustum();
      camera.frustum.aspectRatio =
        scene.drawingBufferWidth / scene.drawingBufferHeight;
      camera.frustum.fov = CesiumMath.toRadians(60.0);

      scene.frameState.passes.render = true;
      scene.frameState.passes.pick = false;

      // Mock frameState, separate from scene.frameState, used for test that call primitive.update directly
      frameState = createFrameState(frameStateContext);

      rectangle1 = Rectangle.fromDegrees(-80.0, 20.0, -70.0, 30.0);
      rectangle2 = Rectangle.fromDegrees(70.0, 20.0, 80.0, 30.0);

      let translation = Cartesian3.multiplyByScalar(
        Cartesian3.normalize(
          ellipsoid.cartographicToCartesian(Rectangle.center(rectangle1)),
          new Cartesian3(),
        ),
        2.0,
        new Cartesian3(),
      );
      rectangleInstance1 = new GeometryInstance({
        geometry: new RectangleGeometry({
          vertexFormat: PerInstanceColorAppearance.VERTEX_FORMAT,
          ellipsoid: ellipsoid,
          rectangle: rectangle1,
        }),
        modelMatrix: Matrix4.fromTranslation(translation, new Matrix4()),
        id: "rectangle1",
        attributes: {
          color: new ColorGeometryInstanceAttribute(1.0, 1.0, 0.0, 1.0),
          show: new ShowGeometryInstanceAttribute(true),
        },
      });

      translation = Cartesian3.multiplyByScalar(
        Cartesian3.normalize(
          ellipsoid.cartographicToCartesian(Rectangle.center(rectangle2)),
          new Cartesian3(),
        ),
        3.0,
        new Cartesian3(),
      );
      rectangleInstance2 = new GeometryInstance({
        geometry: new RectangleGeometry({
          vertexFormat: PerInstanceColorAppearance.VERTEX_FORMAT,
          ellipsoid: ellipsoid,
          rectangle: rectangle2,
        }),
        modelMatrix: Matrix4.fromTranslation(translation, new Matrix4()),
        id: "rectangle2",
        attributes: {
          color: new ColorGeometryInstanceAttribute(0.0, 1.0, 1.0, 1.0),
          show: new ShowGeometryInstanceAttribute(true),
        },
      });
    });

    afterEach(function () {
      scene.primitives.removeAll();
      primitive = primitive && !primitive.isDestroyed() && primitive.destroy();
    });

    function timedLineGeometry(positions, times) {
      return new Geometry({
        attributes: {
          position: new GeometryAttribute({
            componentDatatype: ComponentDatatype.DOUBLE,
            componentsPerAttribute: 3,
            values: positions,
          }),
          st: new GeometryAttribute({
            componentDatatype: ComponentDatatype.FLOAT,
            componentsPerAttribute: 2,
            values: times,
          }),
        },
        primitiveType: PrimitiveType.LINES,
        boundingSphere: BoundingSphere.fromVertices(positions),
      });
    }

    it("compacts timed lines in order across changing windows", async function () {
      const n = 32766;
      const positions = new Float64Array(n * 3);
      const times = new Float32Array(n * 2);
      times.fill(0);
      for (let i = 0; i < n; ++i) {
        positions.set([6378137, i, i], 3 * i);
      }
      // Crossing, reversed, equal time, endpoint touch and a disjoint pair.
      times.set([0, 0, 1, 0, 0.9, 0, 0.1, 0, 0.3, 0, 0.3, 0,
        0.5, 0, 0.8, 0, 0.8, 0, 0.9, 0]);
      times.set([0.25, 0, 0.25, 0], times.length - 4);
      const timeWindow = new Cartesian4(0.25, 0, 0.5, 0);
      primitive = new Primitive({
        geometryInstances: new GeometryInstance({
          geometry: timedLineGeometry(positions, times),
          attributes: { color: new ColorGeometryInstanceAttribute(1, 0, 0, 1) },
        }),
        appearance: new PerInstanceColorAppearance({ flat: true, translucent: false }),
        timeWindow,
        asynchronous: false,
        compressVertices: false,
      });
      scene.primitives.add(primitive);
      const read = async () => {
        scene.renderForSpecs();
        const page = primitive._temporalIndices[0];
        expect(primitive._colorCommands[0].indirectBuffer).toBe(page.indirect);
        const staging = context.device.createBuffer({
          size: 20 + n * 2,
          usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
        });
        try {
          const encoder = context.device.createCommandEncoder();
          encoder.copyBufferToBuffer(page.indirect, 0, staging, 0, 20);
          encoder.copyBufferToBuffer(primitive._va[0].indexBuffer._getBuffer(), 0, staging, 20, n * 2);
          context.device.queue.submit([encoder.finish()]);
          await staging.mapAsync(GPUMapMode.READ);
          const data = staging.getMappedRange();
          const args = new Uint32Array(data, 0, 5);
          expect(Array.from(args.subarray(1))).toEqual([1, 0, 0, 0]);
          return Array.from(new Uint16Array(data, 20, args[0]));
        } finally {
          staging.destroy();
        }
      };
      expect(await read()).toEqual([0,1,2,3,4,5,6,7,n-2,n-1]);
      expect(primitive._attributeLocations.batchId).toBeUndefined();
      timeWindow.x = 2;
      timeWindow.z = 3;
      context.beginFrame();
      primitive._temporalIndices[0].update(context);
      context.abortFrame();
      expect(await read()).toEqual([]);
      timeWindow.x = 0;
      expect(await read()).toEqual(Array.from({length: n}, (_, i) => i));
      const group = primitive._temporalIndices[0].group;
      scene.primitives.remove(primitive);
      primitive.destroy();
      expect(group.pages.size).toBe(0);
    });

    it("keeps timed line input immutable when a transform requires a copy", function () {
      const positions = new Float64Array(512 * 3);
      for (let i = 0; i < 512; ++i) {
        positions.set([6378137, i, i], 3 * i);
      }
      const original = positions.slice();
      primitive = new Primitive({
        geometryInstances: new GeometryInstance({
          geometry: timedLineGeometry(positions, new Float32Array(512 * 2)),
          modelMatrix: Matrix4.fromTranslation(Cartesian3.UNIT_X),
          attributes: {
            color: ColorGeometryInstanceAttribute.fromColor(Color.RED),
          },
        }),
        appearance: new PerInstanceColorAppearance({ flat: true }),
        timeWindow: new Cartesian4(0, 0, 1, 0),
        asynchronous: false,
        compressVertices: false,
      });

      frameState.scene3DOnly = false;
      primitive.update(frameState);
      expect(primitive._attributeLocations.batchId).toBeDefined();
      expect(positions).toEqual(original);
    });

    it("default constructs", function () {
      primitive = new Primitive();
      expect(primitive.geometryInstances).not.toBeDefined();
      expect(primitive.appearance).not.toBeDefined();
      expect(primitive.depthFailAppearance).not.toBeDefined();
      expect(primitive.modelMatrix).toEqual(Matrix4.IDENTITY);
      expect(primitive.show).toEqual(true);
      expect(primitive.vertexCacheOptimize).toEqual(false);
      expect(primitive.interleave).toEqual(false);
      expect(primitive.compressVertices).toEqual(true);
      expect(primitive.releaseGeometryInstances).toEqual(true);
      expect(primitive.allowPicking).toEqual(true);
      expect(primitive.cull).toEqual(true);
      expect(primitive.asynchronous).toEqual(true);
      expect(primitive.debugShowBoundingVolume).toEqual(false);
    });

    it("Constructs with options", function () {
      const geometryInstances = {};
      const appearance = {};
      const depthFailAppearance = {};
      const modelMatrix = Matrix4.fromUniformScale(5.0);

      primitive = new Primitive({
        geometryInstances: geometryInstances,
        appearance: appearance,
        depthFailAppearance: depthFailAppearance,
        modelMatrix: modelMatrix,
        show: false,
        vertexCacheOptimize: true,
        interleave: true,
        compressVertices: false,
        releaseGeometryInstances: false,
        allowPicking: false,
        cull: false,
        asynchronous: false,
        debugShowBoundingVolume: true,
      });

      expect(primitive.geometryInstances).toEqual(geometryInstances);
      expect(primitive.appearance).toEqual(appearance);
      expect(primitive.depthFailAppearance).toEqual(depthFailAppearance);
      expect(primitive.modelMatrix).toEqual(modelMatrix);
      expect(primitive.show).toEqual(false);
      expect(primitive.vertexCacheOptimize).toEqual(true);
      expect(primitive.interleave).toEqual(true);
      expect(primitive.compressVertices).toEqual(false);
      expect(primitive.releaseGeometryInstances).toEqual(false);
      expect(primitive.allowPicking).toEqual(false);
      expect(primitive.cull).toEqual(false);
      expect(primitive.asynchronous).toEqual(false);
      expect(primitive.debugShowBoundingVolume).toEqual(true);
    });

    it("releases geometry instances when releaseGeometryInstances is true", function () {
      primitive = new Primitive({
        geometryInstances: [rectangleInstance1, rectangleInstance2],
        appearance: new PerInstanceColorAppearance(),
        releaseGeometryInstances: true,
        asynchronous: false,
      });

      expect(primitive.geometryInstances).toBeDefined();
      scene.primitives.add(primitive);
      scene.renderForSpecs();
      expect(primitive.geometryInstances).not.toBeDefined();
    });

    it("does not release geometry instances when releaseGeometryInstances is false", function () {
      primitive = new Primitive({
        geometryInstances: [rectangleInstance1, rectangleInstance2],
        appearance: new PerInstanceColorAppearance(),
        releaseGeometryInstances: false,
        asynchronous: false,
      });

      expect(primitive.geometryInstances).toBeDefined();
      scene.primitives.add(primitive);
      scene.renderForSpecs();
      expect(primitive.geometryInstances).toBeDefined();
    });

    it("does not render when geometryInstances is an empty array", function () {
      primitive = new Primitive({
        geometryInstances: [],
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      frameState.commandList.length = 0;
      primitive.update(frameState);
      expect(frameState.commandList.length).toEqual(0);
    });

    it("does not render when show is false", function () {
      primitive = new Primitive({
        geometryInstances: [rectangleInstance1, rectangleInstance2],
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      primitive.update(frameState);
      expect(frameState.commandList.length).toBeGreaterThan(0);

      frameState.commandList.length = 0;
      primitive.show = false;
      primitive.update(frameState);
      expect(frameState.commandList.length).toEqual(0);
    });

    it("does not render other than for the color or pick pass", function () {
      primitive = new Primitive({
        geometryInstances: [rectangleInstance1, rectangleInstance2],
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      frameState.passes.render = false;
      frameState.passes.pick = false;

      primitive.update(frameState);
      expect(frameState.commandList.length).toEqual(0);
    });

    it("does not render when scene3DOnly is true and the scene mode is SCENE2D", function () {
      primitive = new Primitive({
        geometryInstances: [rectangleInstance1, rectangleInstance2],
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      frameState.mode = SceneMode.SCENE2D;
      frameState.scene3DOnly = true;

      primitive.update(frameState);
      expect(frameState.commandList.length).toEqual(0);
    });

    it("does not render when scene3DOnly is true and the scene mode is COLUMBUS_VIEW", function () {
      primitive = new Primitive({
        geometryInstances: [rectangleInstance1, rectangleInstance2],
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      frameState.mode = SceneMode.COLUMBUS_VIEW;
      frameState.scene3DOnly = true;

      primitive.update(frameState);
      expect(frameState.commandList.length).toEqual(0);
    });

    it("shares WGSL stages while keeping each primitive's color and pick ID", async function () {
      function addPage(instance) {
        return scene.primitives.add(
          new Primitive({
            geometryInstances: instance,
            appearance: new PerInstanceColorAppearance({
              flat: true,
              translucent: false,
            }),
            asynchronous: false,
          }),
        );
      }
      primitive = addPage(rectangleInstance1);
      const other = addPage(rectangleInstance2);
      try {
        scene.camera.setView({ destination: rectangle2 });
        expectWebGPUPixels(await readWebGPUScenePixels(scene), [
          0, 255, 255, 255,
        ]);
        expect((await scene.pickAsync(Cartesian2.ZERO))?.id).toBe("rectangle2");
        expect(primitive._sp.vertexModule).toBe(other._sp.vertexModule);
        expect(primitive._sp.getPickProgram().vertexModule).toBe(
          other._sp.vertexModule,
        );
        expect(primitive._sp.getBindGroups).not.toBe(other._sp.getBindGroups);
        expect(primitive._batchTable._texture).toBeUndefined();
      } finally {
        scene.primitives.remove(other);
        other.destroy();
      }

      scene.camera.setView({ destination: rectangle1 });
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [255, 255, 0, 255]);
      expect((await scene.pickAsync(Cartesian2.ZERO))?.id).toBe("rectangle1");
    });

    it("reuses packed instance values until an attribute changes", function () {
      const bindings = {
        uniformState: frameStateContext.uniformState,
        allocateUniformBuffer: (values) => values,
        allocateStorageBuffer: (values) => values,
        getBindGroup: (pipeline, command, entries) => entries,
      };
      for (const instances of [
        [rectangleInstance1],
        [rectangleInstance1, rectangleInstance2],
      ]) {
        primitive = new Primitive({
          geometryInstances: instances,
          appearance: new PerInstanceColorAppearance(),
          asynchronous: false,
        });
        primitive.update(frameState);
        const command = primitive._colorCommands[0];
        function pack() {
          const [entries] = command.shaderProgram.getBindGroups(
            {},
            command,
            bindings,
          );
          // Only batches need a separate instance storage binding.
          expect(entries.length).toBe(instances.length === 1 ? 1 : 2);
          return entries.at(-1).resource.slice(-12 * instances.length);
        }
        const read = spyOn(
          primitive._batchTable,
          "getBatchedAttribute",
        ).and.callThrough();
        const packed = pack();
        expect(Array.from(packed.slice(0, 4))).toEqual([1, 1, 0, 1]);
        if (instances.length === 2) {
          expect(Array.from(packed.slice(12, 16))).toEqual([0, 1, 1, 1]);
        }
        read.calls.reset();
        expect(pack()).toEqual(packed);
        expect(read).not.toHaveBeenCalled();
        primitive.getGeometryInstanceAttributes("rectangle1").color = [
          255, 0, 0, 255,
        ];
        expect(Array.from(pack().slice(0, 4))).toEqual([1, 0, 0, 1]);
        primitive = primitive.destroy();
      }
    });

    it("keeps the batch texture available for custom command builders", function () {
      let texture;
      primitive = new Primitive({
        geometryInstances: rectangleInstance1,
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
        _updateAndQueueCommandsFunction: (owner, frame, commands) => {
          texture = commands[0].uniformMap.batchTexture();
        },
      });
      primitive.update(frameState);
      expect(texture).toBeDefined();
    });

    it("renders a geometry offset stored as an unsigned vertex attribute", async function () {
      const rectangle = Rectangle.fromDegrees(-1.0, -1.0, 1.0, 1.0);
      primitive = scene.primitives.add(
        new Primitive({
          geometryInstances: new GeometryInstance({
            id: "offset",
            geometry: new RectangleGeometry({
              rectangle,
              vertexFormat: PerInstanceColorAppearance.FLAT_VERTEX_FORMAT,
              offsetAttribute: GeometryOffsetAttribute.ALL,
            }),
            attributes: {
              color: ColorGeometryInstanceAttribute.fromColor(Color.RED),
              offset: new OffsetGeometryInstanceAttribute(0.0, 0.0, 0.0),
            },
          }),
          appearance: new PerInstanceColorAppearance({
            flat: true,
            translucent: false,
          }),
          asynchronous: false,
        }),
      );
      scene.camera.setView({ destination: rectangle });
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [255, 0, 0, 255]);

      primitive.getGeometryInstanceAttributes("offset").offset =
        OffsetGeometryInstanceAttribute.toValue(
          new Cartesian3(0.0, 0.0, 10000000.0),
        );
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("renders in two passes for closed, translucent geometry", async function () {
      primitive = new Primitive({
        geometryInstances: new GeometryInstance({
          geometry: BoxGeometry.fromDimensions({
            vertexFormat: PerInstanceColorAppearance.VERTEX_FORMAT,
            dimensions: new Cartesian3(500000.0, 500000.0, 500000.0),
          }),
          id: "box",
          attributes: {
            color: new ColorGeometryInstanceAttribute(1.0, 1.0, 0.0, 0.5),
          },
        }),
        appearance: new PerInstanceColorAppearance({
          closed: true,
          translucent: true,
        }),
        asynchronous: false,
      });

      const frameState = scene.frameState;
      frameState.commandList.length = 0;

      // set scene3DOnly to true so that the geometry is not split due to the IDL
      frameState.scene3DOnly = true;
      scene.primitives.add(primitive);
      scene.render();
      expect(frameState.commandList.length).toEqual(2);
    });

    async function verifyPrimitiveRender(primitive, rectangle) {
      scene.primitives.removeAll();
      if (defined(rectangle)) {
        scene.camera.setView({ destination: rectangle });
      }
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(primitive);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    }

    it("renders in Columbus view when scene3DOnly is false", async function () {
      scene.frameState.scene3DOnly = false;
      primitive = new Primitive({
        geometryInstances: [rectangleInstance1, rectangleInstance2],
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      scene.morphToColumbusView(0);
      await verifyPrimitiveRender(primitive, rectangle1);
      await verifyPrimitiveRender(primitive, rectangle2);
    });

    it("renders in 2D when scene3DOnly is false", async function () {
      scene.frameState.scene3DOnly = false;
      primitive = new Primitive({
        geometryInstances: [rectangleInstance1, rectangleInstance2],
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      scene.morphTo2D(0);
      await verifyPrimitiveRender(primitive, rectangle1);
      await verifyPrimitiveRender(primitive, rectangle2);
    });

    it("renders RTC", async function () {
      const dimensions = new Cartesian3(400.0, 300.0, 500.0);
      const positionOnEllipsoid = Cartesian3.fromDegrees(-105.0, 45.0);
      const boxModelMatrix = Matrix4.multiplyByTranslation(
        FixedFrameTransforms.eastNorthUpToFixedFrame(positionOnEllipsoid),
        new Cartesian3(0.0, 0.0, dimensions.z * 0.5),
        new Matrix4(),
      );

      const boxGeometry = BoxGeometry.createGeometry(
        BoxGeometry.fromDimensions({
          vertexFormat: PerInstanceColorAppearance.VERTEX_FORMAT,
          dimensions: dimensions,
        }),
      );

      const positions = boxGeometry.attributes.position.values;
      const newPositions = new Float32Array(positions.length);
      for (let i = 0; i < positions.length; ++i) {
        newPositions[i] = positions[i];
      }
      boxGeometry.attributes.position.values = newPositions;
      boxGeometry.attributes.position.componentDatatype =
        ComponentDatatype.FLOAT;

      BoundingSphere.transform(
        boxGeometry.boundingSphere,
        boxModelMatrix,
        boxGeometry.boundingSphere,
      );

      const boxGeometryInstance = new GeometryInstance({
        geometry: boxGeometry,
        attributes: {
          color: new ColorGeometryInstanceAttribute(1.0, 0.0, 0.0, 0.5),
        },
      });

      const primitive = new Primitive({
        geometryInstances: boxGeometryInstance,
        appearance: new PerInstanceColorAppearance({
          closed: true,
        }),
        asynchronous: false,
        allowPicking: false,
        rtcCenter: boxGeometry.boundingSphere.center,
      });

      // create test camera
      const camera = scene.camera;
      const testCamera = new Camera(scene);
      testCamera.viewBoundingSphere(boxGeometry.boundingSphere);
      scene.camera = testCamera;

      scene.frameState.scene3DOnly = true;
      await verifyPrimitiveRender(primitive);

      scene.camera = camera;
    });

    it("renders with depth fail appearance", async function () {
      const rect = Rectangle.fromDegrees(-1.0, -1.0, 1.0, 1.0);
      const translation = Cartesian3.multiplyByScalar(
        Cartesian3.normalize(
          ellipsoid.cartographicToCartesian(Rectangle.center(rect)),
          new Cartesian3(),
        ),
        100.0,
        new Cartesian3(),
      );
      const rectInstance = new GeometryInstance({
        geometry: new RectangleGeometry({
          vertexFormat: PerInstanceColorAppearance.VERTEX_FORMAT,
          ellipsoid: ellipsoid,
          rectangle: rect,
        }),
        modelMatrix: Matrix4.fromTranslation(translation, new Matrix4()),
        id: "rect",
        attributes: {
          color: new ColorGeometryInstanceAttribute(1.0, 1.0, 0.0, 1.0),
        },
      });
      const p0 = new Primitive({
        geometryInstances: rectInstance,
        appearance: new PerInstanceColorAppearance({
          translucent: false,
        }),
        asynchronous: false,
      });

      const rectInstance2 = new GeometryInstance({
        geometry: new RectangleGeometry({
          vertexFormat: PerInstanceColorAppearance.VERTEX_FORMAT,
          ellipsoid: ellipsoid,
          rectangle: rect,
        }),
        id: "rect2",
        attributes: {
          color: new ColorGeometryInstanceAttribute(1.0, 0.0, 0.0, 1.0),
          depthFailColor: new ColorGeometryInstanceAttribute(
            1.0,
            0.0,
            1.0,
            1.0,
          ),
        },
      });
      const p1 = new Primitive({
        geometryInstances: rectInstance2,
        appearance: new PerInstanceColorAppearance({
          translucent: false,
        }),
        depthFailAppearance: new PerInstanceColorAppearance({
          translucent: false,
        }),
        asynchronous: false,
      });

      scene.primitives.add(p0);
      scene.primitives.add(p1);
      scene.camera.setView({ destination: rect });
      scene.renderForSpecs();

      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 0, 255, 255],
      );
    });

    it("pick with depth fail appearance", async function () {
      const rect = Rectangle.fromDegrees(-1.0, -1.0, 1.0, 1.0);
      const translation = Cartesian3.multiplyByScalar(
        Cartesian3.normalize(
          ellipsoid.cartographicToCartesian(Rectangle.center(rect)),
          new Cartesian3(),
        ),
        100.0,
        new Cartesian3(),
      );
      const rectInstance = new GeometryInstance({
        geometry: new RectangleGeometry({
          vertexFormat: PerInstanceColorAppearance.VERTEX_FORMAT,
          ellipsoid: ellipsoid,
          rectangle: rect,
        }),
        modelMatrix: Matrix4.fromTranslation(translation, new Matrix4()),
        id: "rect",
        attributes: {
          color: new ColorGeometryInstanceAttribute(1.0, 1.0, 0.0, 1.0),
        },
      });
      const p0 = new Primitive({
        geometryInstances: rectInstance,
        appearance: new PerInstanceColorAppearance({
          translucent: false,
        }),
        asynchronous: false,
      });

      const rectInstance2 = new GeometryInstance({
        geometry: new RectangleGeometry({
          vertexFormat: PerInstanceColorAppearance.VERTEX_FORMAT,
          ellipsoid: ellipsoid,
          rectangle: rect,
        }),
        id: "rect2",
        attributes: {
          color: new ColorGeometryInstanceAttribute(1.0, 0.0, 0.0, 1.0),
          depthFailColor: new ColorGeometryInstanceAttribute(
            1.0,
            0.0,
            1.0,
            1.0,
          ),
        },
      });
      const p1 = new Primitive({
        geometryInstances: rectInstance2,
        appearance: new PerInstanceColorAppearance({
          translucent: false,
        }),
        depthFailAppearance: new PerInstanceColorAppearance({
          translucent: false,
        }),
        asynchronous: false,
      });

      scene.primitives.add(p0);
      scene.primitives.add(p1);
      scene.camera.setView({ destination: rect });
      scene.renderForSpecs();

      {
        const result = await scene.pickAsync(Cartesian2.ZERO);
        expect(result.primitive).toEqual(p1);
        expect(result.id).toEqual("rect2");
      }
    });

    it("RTC throws with more than one instance", function () {
      expect(function () {
        return new Primitive({
          geometryInstances: [rectangleInstance1, rectangleInstance2],
          appearance: new PerInstanceColorAppearance({
            closed: true,
          }),
          asynchronous: false,
          allowPicking: false,
          rtcCenter: Cartesian3.ZERO,
        });
      }).toThrowDeveloperError();
    });

    it("RTC throws if the scene is not 3D only", function () {
      scene.frameState.scene3DOnly = false;
      const primitive = new Primitive({
        geometryInstances: rectangleInstance1,
        appearance: new PerInstanceColorAppearance({
          closed: true,
        }),
        asynchronous: false,
        allowPicking: false,
        rtcCenter: Cartesian3.ZERO,
      });

      expect(function () {
        primitive.update(scene.frameState);
      }).toThrowDeveloperError();
      primitive.destroy();
    });

    it("updates model matrix for one instance in 3D", function () {
      primitive = new Primitive({
        geometryInstances: rectangleInstance1,
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      primitive.update(frameState);
      const commands = frameState.commandList;
      expect(commands.length).toEqual(1);
      expect(commands[0].modelMatrix).toEqual(primitive.modelMatrix);

      const modelMatrix = Matrix4.fromUniformScale(10.0);
      primitive.modelMatrix = modelMatrix;

      commands.length = 0;
      primitive.update(frameState);
      expect(commands.length).toEqual(1);
      expect(commands[0].modelMatrix).toEqual(modelMatrix);
    });

    it("updates model matrix for more than one instance in 3D with equal model matrices in 3D only scene", function () {
      let modelMatrix = Matrix4.fromUniformScale(2.0);
      rectangleInstance1.modelMatrix = modelMatrix;
      rectangleInstance2.modelMatrix = modelMatrix;

      primitive = new Primitive({
        geometryInstances: [rectangleInstance1, rectangleInstance2],
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      frameState.scene3DOnly = true;

      const commands = frameState.commandList;
      commands.length = 0;
      primitive.update(frameState);
      expect(commands.length).toEqual(1);
      expect(commands[0].modelMatrix).toEqual(modelMatrix);

      modelMatrix = Matrix4.fromUniformScale(10.0);
      primitive.modelMatrix = modelMatrix;

      commands.length = 0;
      primitive.update(frameState);
      expect(commands.length).toEqual(1);
      expect(commands[0].modelMatrix).toEqual(modelMatrix);
    });

    it("computes model matrix when given one for a single instance and for the primitive in 3D only", function () {
      const instanceModelMatrix = Matrix4.fromUniformScale(2.0);

      const dimensions = new Cartesian3(400000.0, 300000.0, 500000.0);
      const positionOnEllipsoid = Cartesian3.fromDegrees(-105.0, 45.0);
      const primitiveModelMatrix = Matrix4.multiplyByTranslation(
        FixedFrameTransforms.eastNorthUpToFixedFrame(positionOnEllipsoid),
        new Cartesian3(0.0, 0.0, dimensions.z * 0.5),
        new Matrix4(),
      );

      const boxGeometry = BoxGeometry.fromDimensions({
        vertexFormat: PerInstanceColorAppearance.VERTEX_FORMAT,
        dimensions: dimensions,
      });
      const boxGeometryInstance = new GeometryInstance({
        geometry: boxGeometry,
        modelMatrix: instanceModelMatrix,
        attributes: {
          color: new ColorGeometryInstanceAttribute(1.0, 0.0, 0.0, 1.0),
        },
      });
      primitive = new Primitive({
        geometryInstances: boxGeometryInstance,
        modelMatrix: primitiveModelMatrix,
        appearance: new PerInstanceColorAppearance({
          translucent: false,
          closed: true,
        }),
        asynchronous: false,
      });

      const expectedModelMatrix = Matrix4.multiplyTransformation(
        primitiveModelMatrix,
        instanceModelMatrix,
        new Matrix4(),
      );

      frameState.scene3DOnly = true;

      const commands = frameState.commandList;
      commands.length = 0;
      primitive.update(frameState);
      expect(commands.length).toEqual(1);
      expect(commands[0].modelMatrix).toEqual(expectedModelMatrix);
    });

    it("update model matrix throws in Columbus view", function () {
      primitive = new Primitive({
        geometryInstances: [rectangleInstance1, rectangleInstance2],
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      frameState.mode = SceneMode.COLUMBUS_VIEW;
      frameState.scene3DOnly = false;

      const commands = frameState.commandList;
      commands.length = 0;
      primitive.update(frameState);
      expect(commands.length).toEqual(1);
      expect(commands[0].modelMatrix).toEqual(Matrix4.IDENTITY);

      const modelMatrix = Matrix4.fromUniformScale(10.0);
      primitive.modelMatrix = modelMatrix;

      commands.length = 0;
      expect(function () {
        primitive.update(frameState);
      }).toThrowDeveloperError();
    });

    it("update model matrix throws in 2D", function () {
      primitive = new Primitive({
        geometryInstances: [rectangleInstance1, rectangleInstance2],
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      frameState.mode = SceneMode.SCENE2D;
      frameState.scene3DOnly = false;

      const commands = frameState.commandList;
      primitive.update(frameState);
      expect(commands.length).toEqual(1);
      expect(commands[0].modelMatrix).toEqual(Matrix4.IDENTITY);

      const modelMatrix = Matrix4.fromUniformScale(10.0);
      primitive.modelMatrix = modelMatrix;

      commands.length = 0;
      expect(function () {
        primitive.update(frameState);
      }).toThrowDeveloperError();
    });

    it("renders bounding volume with debugShowBoundingVolume", async function () {
      primitive = new Primitive({
        geometryInstances: rectangleInstance1,
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
        debugShowBoundingVolume: true,
      });

      scene.primitives.add(primitive);
      scene.camera.setView({ destination: rectangle1 });
      {
        const rgba = Array.from(await readWebGPUScenePixels(scene));
        expect(rgba[0]).not.toEqual(0);
        expect(rgba[1]).toBeGreaterThanOrEqual(0);
        expect(rgba[2]).toBeGreaterThanOrEqual(0);
        expect(rgba[3]).toEqual(255);
      }
    });

    it("transforms to world coordinates", async function () {
      primitive = new Primitive({
        geometryInstances: [rectangleInstance1, rectangleInstance2],
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      await verifyPrimitiveRender(primitive, rectangle1);
      await verifyPrimitiveRender(primitive, rectangle2);
      expect(primitive.modelMatrix).toEqual(Matrix4.IDENTITY);
    });

    it("does not transform to world coordinates", async function () {
      rectangleInstance2.modelMatrix = Matrix4.clone(
        rectangleInstance1.modelMatrix,
      );
      primitive = new Primitive({
        geometryInstances: [rectangleInstance1, rectangleInstance2],
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      scene.frameState.scene3DOnly = true;
      await verifyPrimitiveRender(primitive, rectangle1);
      await verifyPrimitiveRender(primitive, rectangle2);
      expect(primitive.modelMatrix).not.toEqual(Matrix4.IDENTITY);
      scene.frameState.scene3DOnly = true;
    });

    it("get common per instance attributes", function () {
      rectangleInstance2.attributes.not_used = new GeometryInstanceAttribute({
        componentDatatype: ComponentDatatype.FLOAT,
        componentsPerAttribute: 1,
        value: [0.5],
      });

      primitive = new Primitive({
        geometryInstances: [rectangleInstance1, rectangleInstance2],
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      scene.primitives.add(primitive);
      scene.renderForSpecs();

      let attributes = primitive.getGeometryInstanceAttributes("rectangle1");
      expect(attributes.color).toBeDefined();
      expect(attributes.show).toBeDefined();

      attributes = primitive.getGeometryInstanceAttributes("rectangle2");
      expect(attributes.color).toBeDefined();
      expect(attributes.show).toBeDefined();
      expect(attributes.not_used).not.toBeDefined();
    });

    it("modify color instance attribute", async function () {
      primitive = new Primitive({
        geometryInstances: rectangleInstance1,
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      scene.camera.setView({ destination: rectangle1 });
      scene.primitives.add(primitive);
      let pixels;
      {
        const rgba = Array.from(await readWebGPUScenePixels(scene));
        pixels = rgba;
        expect(rgba).not.toEqual([0, 0, 0, 255]);
      }

      const attributes = primitive.getGeometryInstanceAttributes("rectangle1");
      expect(attributes.color).toBeDefined();
      attributes.color = [255, 255, 255, 255];

      {
        const rgba = Array.from(await readWebGPUScenePixels(scene));
        expect(rgba).not.toEqual([0, 0, 0, 255]);
        expect(rgba).not.toEqual(pixels);
      }
    });

    it("modify show instance attribute", async function () {
      primitive = new Primitive({
        geometryInstances: rectangleInstance1,
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      scene.primitives.add(primitive);
      scene.camera.setView({ destination: rectangle1 });
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      const attributes = primitive.getGeometryInstanceAttributes("rectangle1");
      expect(attributes.show).toBeDefined();
      attributes.show = [0];

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("get bounding sphere from per instance attribute", async function () {
      primitive = new Primitive({
        geometryInstances: rectangleInstance1,
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      await verifyPrimitiveRender(primitive, rectangle1);

      const attributes = primitive.getGeometryInstanceAttributes("rectangle1");
      expect(attributes.boundingSphere).toBeDefined();
    });

    it("renders with distance display condition per instance attribute", async function () {
      if (!context.floatingPointTexture) {
        return;
      }

      const near = 10000.0;
      const far = 1000000.0;
      const rect = Rectangle.fromDegrees(-1.0, -1.0, 1.0, 1.0);
      const translation = Cartesian3.multiplyByScalar(
        Cartesian3.normalize(
          ellipsoid.cartographicToCartesian(Rectangle.center(rect)),
          new Cartesian3(),
        ),
        2.0,
        new Cartesian3(),
      );
      const rectInstance = new GeometryInstance({
        geometry: new RectangleGeometry({
          vertexFormat: PerInstanceColorAppearance.VERTEX_FORMAT,
          ellipsoid: ellipsoid,
          rectangle: rect,
        }),
        modelMatrix: Matrix4.fromTranslation(translation, new Matrix4()),
        id: "rect",
        attributes: {
          color: new ColorGeometryInstanceAttribute(1.0, 1.0, 0.0, 1.0),
          distanceDisplayCondition:
            new DistanceDisplayConditionGeometryInstanceAttribute(near, far),
        },
      });

      primitive = new Primitive({
        geometryInstances: rectInstance,
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      scene.primitives.add(primitive);
      scene.camera.setView({ destination: rect });
      scene.renderForSpecs();

      const boundingSphere =
        primitive.getGeometryInstanceAttributes("rect").boundingSphere;
      const center = boundingSphere.center;
      const radius = boundingSphere.radius;

      scene.camera.lookAt(
        center,
        new HeadingPitchRange(0.0, -CesiumMath.PI_OVER_TWO, radius),
      );
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.camera.lookAt(
        center,
        new HeadingPitchRange(
          0.0,
          -CesiumMath.PI_OVER_TWO,
          radius + near + 1.0,
        ),
      );
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      scene.camera.lookAt(
        center,
        new HeadingPitchRange(0.0, -CesiumMath.PI_OVER_TWO, radius + far + 1.0),
      );
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("primitive with display condition properly transforms boundingSphere", function () {
      const near = 10000.0;
      const far = 1000000.0;
      const translation = new Cartesian3(10, 20, 30);

      const cylinder = new GeometryInstance({
        id: "cylinder",
        vertexFormat: PerInstanceColorAppearance.VERTEX_FORMAT,
        geometry: new CylinderGeometry({
          length: 10,
          topRadius: 10,
          bottomRadius: 10,
        }),
        attributes: {
          color: new ColorGeometryInstanceAttribute(1.0, 1.0, 0.0, 1.0),
          show: new ShowGeometryInstanceAttribute(true),
          distanceDisplayCondition:
            new DistanceDisplayConditionGeometryInstanceAttribute(near, far),
        },
      });

      primitive = new Primitive({
        geometryInstances: cylinder,
        appearance: new PerInstanceColorAppearance(),
        modelMatrix: Matrix4.fromTranslation(translation, new Matrix4()),
        asynchronous: false,
      });

      scene.primitives.add(primitive);
      scene.frameState.scene3DOnly = true;
      scene.renderForSpecs();

      const boundingSphere =
        primitive.getGeometryInstanceAttributes("cylinder").boundingSphere;
      const center = boundingSphere.center;
      expect(center).toEqual(translation);
    });

    it("primitive without display condition properly transforms boundingSphere", function () {
      const translation = new Cartesian3(10, 20, 30);

      const cylinder = new GeometryInstance({
        id: "cylinder",
        vertexFormat: PerInstanceColorAppearance.VERTEX_FORMAT,
        geometry: new CylinderGeometry({
          length: 10,
          topRadius: 10,
          bottomRadius: 10,
        }),
        attributes: {
          color: new ColorGeometryInstanceAttribute(1.0, 1.0, 0.0, 1.0),
          show: new ShowGeometryInstanceAttribute(true),
        },
      });

      primitive = new Primitive({
        geometryInstances: cylinder,
        appearance: new PerInstanceColorAppearance(),
        modelMatrix: Matrix4.fromTranslation(translation, new Matrix4()),
        asynchronous: false,
      });

      scene.primitives.add(primitive);
      scene.frameState.scene3DOnly = true;
      scene.renderForSpecs();

      const boundingSphere =
        primitive.getGeometryInstanceAttributes("cylinder").boundingSphere;
      const center = boundingSphere.center;
      expect(center).toEqual(translation);
    });

    it("getGeometryInstanceAttributes returns same object each time", async function () {
      primitive = new Primitive({
        geometryInstances: rectangleInstance1,
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      await verifyPrimitiveRender(primitive, rectangle1);

      const attributes = primitive.getGeometryInstanceAttributes("rectangle1");
      const attributes2 = primitive.getGeometryInstanceAttributes("rectangle1");
      expect(attributes).toBe(attributes2);
    });

    it("picking", async function () {
      primitive = new Primitive({
        geometryInstances: [rectangleInstance1, rectangleInstance2],
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      await verifyPrimitiveRender(primitive, rectangle1);

      {
        const result = await scene.pickAsync(Cartesian2.ZERO);
        expect(result.primitive).toEqual(primitive);
        expect(result.id).toEqual("rectangle1");
      }

      await verifyPrimitiveRender(primitive, rectangle2);

      {
        const result = await scene.pickAsync(Cartesian2.ZERO);
        expect(result.primitive).toEqual(primitive);
        expect(result.id).toEqual("rectangle2");
      }
    });

    it("does not pick when allowPicking is false", async function () {
      primitive = new Primitive({
        geometryInstances: [rectangleInstance1],
        appearance: new PerInstanceColorAppearance(),
        allowPicking: false,
        asynchronous: false,
      });

      await verifyPrimitiveRender(primitive, rectangle1);

      expect(await scene.pickAsync(Cartesian2.ZERO)).toBeUndefined();
    });

    it("does not cull when cull is false", function () {
      primitive = new Primitive({
        geometryInstances: rectangleInstance1,
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
        cull: false,
      });

      frameState.commandList.length = 0;
      primitive.update(frameState);
      expect(frameState.commandList[0].cull).toEqual(false);
    });

    it("update throws when geometry primitive types are different", function () {
      primitive = new Primitive({
        geometryInstances: [
          new GeometryInstance({
            geometry: new Geometry({
              attributes: {
                position: new GeometryAttribute({
                  componentDatatype: ComponentDatatype.FLOAT,
                  componentsPerAttribute: 3,
                  values: new Float32Array([1.0, 2.0, 3.0, 4.0]),
                }),
              },
              primitiveType: PrimitiveType.LINES,
            }),
          }),
          new GeometryInstance({
            geometry: new Geometry({
              attributes: {
                position: new GeometryAttribute({
                  componentDatatype: ComponentDatatype.FLOAT,
                  componentsPerAttribute: 3,
                  values: new Float32Array([1.0, 2.0, 3.0, 4.0, 5.0, 6.0]),
                }),
              },
              primitiveType: PrimitiveType.TRIANGLES,
            }),
          }),
        ],
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      expect(function () {
        primitive.update(frameState);
      }).toThrowDeveloperError();
    });

    it("failed geometry throws on next update", async function () {
      primitive = new Primitive({
        geometryInstances: [
          new GeometryInstance({
            geometry: new BadGeometry(),
          }),
        ],
        appearance: new MaterialAppearance({
          materialSupport: MaterialAppearance.MaterialSupport.ALL,
        }),
        compressVertices: false,
      });

      scene.frameState.afterRender.length = 0;
      scene.primitives.add(primitive);

      await pollToPromise(function () {
        for (let i = 0; i < frameState.afterRender.length; ++i) {
          frameState.afterRender[i]();
          return true;
        }

        primitive.update(frameState);
        return false;
      });

      expect(function () {
        scene.render();
      }).toThrow();
    });

    it("internally invalid asynchronous geometry becomes ready", async function () {
      primitive = new Primitive({
        geometryInstances: [
          new GeometryInstance({
            geometry: PolygonGeometry.fromPositions({
              positions: [],
            }),
          }),
        ],
        appearance: new MaterialAppearance({
          materialSupport: MaterialAppearance.MaterialSupport.ALL,
        }),
        compressVertices: false,
      });

      scene.frameState.afterRender.length = 0;

      await pollToPromise(function () {
        for (let i = 0; i < frameState.afterRender.length; ++i) {
          frameState.afterRender[i]();
          return true;
        }

        primitive.update(frameState);
        return false;
      });

      expect(primitive.ready).toBe(true);
    });

    it("internally invalid synchronous geometry resolves promise and sets ready", function () {
      primitive = new Primitive({
        geometryInstances: [
          new GeometryInstance({
            geometry: PolygonGeometry.fromPositions({
              positions: [],
            }),
          }),
        ],
        appearance: new MaterialAppearance({
          materialSupport: MaterialAppearance.MaterialSupport.ALL,
        }),
        asynchronous: false,
        compressVertices: false,
      });

      scene.frameState.afterRender.length = 0;

      return pollToPromise(function () {
        if (scene.frameState.afterRender.length > 0) {
          scene.frameState.afterRender[0]();
          return true;
        }
        primitive.update(scene.frameState);
        return false;
      }).then(function () {
        expect(primitive.ready).toBe(true);
      });
    });

    it("can mix valid and invalid geometry", function () {
      const instances = [];
      instances.push(rectangleInstance1);
      instances.push(
        new GeometryInstance({
          geometry: PolygonGeometry.fromPositions({
            positions: [],
          }),
          attributes: {
            color: new ColorGeometryInstanceAttribute(1.0, 0.0, 1.0, 1.0),
          },
          id: "invalid",
        }),
      );
      instances.push(rectangleInstance2);

      primitive = new Primitive({
        geometryInstances: instances,
        appearance: new PerInstanceColorAppearance({
          flat: true,
        }),
      });

      return pollToPromise(function () {
        primitive.update(frameState);
        if (frameState.afterRender.length > 0) {
          frameState.afterRender[0]();
        }
        return primitive.ready;
      }).then(function () {
        expect(
          primitive.getGeometryInstanceAttributes("rectangle1").boundingSphere,
        ).toBeDefined();
        expect(
          primitive.getGeometryInstanceAttributes("rectangle2").boundingSphere,
        ).toBeDefined();
        expect(
          primitive.getGeometryInstanceAttributes("invalid").boundingSphere,
        ).not.toBeDefined();
      });
    });

    it("shader validation", function () {
      primitive = new Primitive({
        geometryInstances: [rectangleInstance1, rectangleInstance2],
        appearance: new MaterialAppearance({
          materialSupport: MaterialAppearance.MaterialSupport.ALL,
        }),
        asynchronous: false,
        compressVertices: false,
      });

      expect(function () {
        primitive.update(frameState);
      }).toThrowDeveloperError();
    });

    it("draws and picks point sprites with the same WGSL visibility and coverage", async function () {
      const x = ellipsoid.maximumRadius;
      const positions = new Float64Array([x, 20, 0, x, 0, 0]);
      const instance = new GeometryInstance({
        id: "sprites",
        geometry: new Geometry({
          primitiveType: PrimitiveType.POINTS,
          attributes: {
            position: new GeometryAttribute({
              componentDatatype: ComponentDatatype.DOUBLE,
              componentsPerAttribute: 3,
              values: positions,
            }),
          },
          boundingSphere: BoundingSphere.fromVertices(positions),
        }),
        attributes: { color: ColorGeometryInstanceAttribute.fromColor(Color.LIME) },
      });
      const appearance = new PerInstanceColorAppearance({
        flat: true,
        translucent: false,
        uniforms: { enabled: 1, radius: 0.25 },
        vertexShaderSource: `
          fn vertexMain(input: PrimitiveVertexInput) -> vec3f { return input.position; }
          fn pointVisible(input: PrimitiveVertexInput) -> bool {
            return appearanceUniforms.enabled > 0.0;
          }
        `,
        fragmentShaderSource: `
          fn fragmentMain(input: PrimitiveFragmentInput) -> vec4f {
            if (distance(input.pointCoord, vec2f(0.5)) > appearanceUniforms.radius) { discard; }
            return input.color;
          }
        `,
      });
      primitive = scene.primitives.add(new Primitive({
        geometryInstances: instance,
        appearance,
        pointSize: 12,
        asynchronous: false,
        interleave: true,
      }));
      const camera = scene.camera;
      camera.position = new Cartesian3(x + 10, 0, 0);
      camera.direction = Cartesian3.negate(Cartesian3.UNIT_X, new Cartesian3());
      camera.up = Cartesian3.clone(Cartesian3.UNIT_Z);
      expect(primitive.pointSize).toBe(12);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), Color.LIME.toBytes());
      expect((await scene.pickAsync(Cartesian2.ZERO))?.id).toBe("sprites");
      appearance.uniforms.enabled = 0;
      expectWebGPUPixels(await readWebGPUScenePixels(scene), Color.BLACK.toBytes());
      expect(await scene.pickAsync(Cartesian2.ZERO)).toBeUndefined();
      appearance.uniforms.enabled = 1;
      appearance.uniforms.radius = -1;
      expect(await scene.pickAsync(Cartesian2.ZERO)).toBeUndefined();
    });

    it("rejects invalid sprite diameters and incompatible geometry", function () {
      for (const pointSize of [0, -1, NaN, Infinity]) {
        expect(() => new Primitive({ pointSize })).toThrowDeveloperError();
      }
      primitive = new Primitive({
        geometryInstances: rectangleInstance1,
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
        pointSize: 2,
      });
      expect(() => primitive.update(frameState)).toThrowDeveloperError();
    });

    it("uses WGSL appearance overrides in color and picking passes", async function () {
      const appearance = new PerInstanceColorAppearance({
        flat: true,
        translucent: false,
        uniforms: {
          tint: Color.LIME,
          shift: 0,
        },
        vertexShaderSource: `
          fn vertexMain(input: PrimitiveVertexInput) -> vec3f {
            return input.position + vec3f(0.0, 0.0, appearanceUniforms.shift);
          }
        `,
        fragmentShaderSource: `
          fn fragmentMain(input: PrimitiveFragmentInput) -> vec4f {
            return appearanceUniforms.tint;
          }
        `,
      });
      primitive = new Primitive({
        geometryInstances: rectangleInstance1,
        appearance,
        asynchronous: false,
      });
      scene.primitives.add(primitive);
      scene.camera.setView({ destination: rectangle1 });

      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        Color.LIME.toBytes(),
      );
      expect((await scene.pickAsync(Cartesian2.ZERO))?.id).toBe("rectangle1");

      appearance.uniforms.tint = Color.TRANSPARENT;
      expect(await scene.pickAsync(Cartesian2.ZERO)).toBeUndefined();

      appearance.uniforms.tint = Color.LIME;
      appearance.uniforms.shift = 10000000;
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        Color.BLACK.toBytes(),
      );
    });

    it("setting per instance attribute throws when value is undefined", function () {
      primitive = new Primitive({
        geometryInstances: rectangleInstance1,
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      primitive.update(frameState);
      const attributes = primitive.getGeometryInstanceAttributes("rectangle1");

      expect(function () {
        attributes.color = undefined;
      }).toThrowDeveloperError();
    });

    it("can disable picking when asynchronous", function () {
      primitive = new Primitive({
        geometryInstances: rectangleInstance1,
        appearance: new PerInstanceColorAppearance(),
        asynchronous: true,
        allowPicking: false,
      });

      frameState.afterRender.length = 0;
      scene.primitives.add(primitive);

      return pollToPromise(function () {
        if (frameState.afterRender.length > 0) {
          frameState.afterRender[0]();
        }
        scene.render();
        return primitive.ready;
      }).then(function () {
        const attributes =
          primitive.getGeometryInstanceAttributes("rectangle1");
        expect(function () {
          attributes.color = undefined;
        }).toThrowDeveloperError();
      });
    });

    it("getGeometryInstanceAttributes throws without id", function () {
      primitive = new Primitive({
        geometryInstances: rectangleInstance1,
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      scene.primitives.add(primitive);
      scene.renderForSpecs();

      expect(function () {
        primitive.getGeometryInstanceAttributes();
      }).toThrowDeveloperError();
    });

    it("getGeometryInstanceAttributes throws if update was not called", function () {
      primitive = new Primitive({
        geometryInstances: rectangleInstance1,
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      expect(function () {
        primitive.getGeometryInstanceAttributes("rectangle1");
      }).toThrowDeveloperError();
    });

    it("getGeometryInstanceAttributes returns undefined if id does not exist", function () {
      primitive = new Primitive({
        geometryInstances: rectangleInstance1,
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      scene.primitives.add(primitive);
      scene.renderForSpecs();

      expect(
        primitive.getGeometryInstanceAttributes("unknown"),
      ).not.toBeDefined();
    });

    it("isDestroyed", function () {
      primitive = new Primitive();
      expect(primitive.isDestroyed()).toEqual(false);
      primitive.destroy();
      expect(primitive.isDestroyed()).toEqual(true);
    });

    it("renders when using asynchronous pipeline", function () {
      primitive = new Primitive({
        geometryInstances: rectangleInstance1,
        appearance: new PerInstanceColorAppearance({
          flat: true,
        }),
      });

      const frameState = scene.frameState;
      return pollToPromise(function () {
        primitive.update(frameState);
        for (let i = 0; i < frameState.afterRender.length; ++i) {
          frameState.afterRender[i]();
        }
        return primitive.ready;
      }).then(async function () {
        await verifyPrimitiveRender(primitive, rectangle1);
      });
    });

    it("destroy before asynchronous pipeline is complete", function () {
      primitive = new Primitive({
        geometryInstances: rectangleInstance1,
        appearance: new PerInstanceColorAppearance(),
      });

      primitive.update(frameState);

      primitive.destroy();
      expect(primitive.isDestroyed()).toEqual(true);
    });

    // In 2D, the bounding sphere should still be centered at the 3D height, otherwise clipping issues can occur.
    it("computes correct 2D bounding spheres", function () {
      // Create a rectangle with non-zero height
      const height = 10000000.0;
      const rectangle = Rectangle.fromDegrees(-80.0, 20.0, -70.0, 30.0);
      const rectangleInstance = new GeometryInstance({
        geometry: new RectangleGeometry({
          vertexFormat: PerInstanceColorAppearance.VERTEX_FORMAT,
          ellipsoid: ellipsoid,
          rectangle: rectangle,
          height: height,
        }),
        id: "rect2D",
        attributes: {
          color: new ColorGeometryInstanceAttribute(1.0, 0.0, 0.0, 1.0),
          show: new ShowGeometryInstanceAttribute(true),
        },
      });

      primitive = new Primitive({
        geometryInstances: rectangleInstance,
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      frameState.scene3DOnly = false;
      frameState.mode = SceneMode.SCENE2D;
      frameState.commandList.length = 0;
      primitive.update(frameState);

      expect(frameState.commandList.length).toEqual(1);
      const command = frameState.commandList[0];
      expect(command.boundingVolume).toBeDefined();
      expect(command.boundingVolume.center.x).toBeCloseTo(height, 1);
    });
  },
  "WebGL",
);
