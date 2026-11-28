import {
  BoxGeometry,
  Cartesian2,
  Cartesian3,
  Color,
  ColorGeometryInstanceAttribute,
  Ellipsoid,
  FixedFrameTransforms,
  GeometryInstance,
  PolygonGeometry,
  Rectangle,
  RectangleGeometry,
  ShowGeometryInstanceAttribute,
  destroyObject,
} from "@cesium/core";
import {
  Pass,
  RenderState,
  ClassificationPrimitive,
  ClassificationType,
  InvertClassification,
  MaterialAppearance,
  PerInstanceColorAppearance,
  Primitive,
  StencilConstants,
} from "../../index.js";
import { createWebGPUScene } from "../../../../Specs/createScene.js";
import {
  expectWebGPUPixels,
  readWebGPUScenePixels,
} from "../../../../Specs/webgpu.js";
import pollToPromise from "../../../../Specs/pollToPromise.js";

describe(
  "Scene/ClassificationPrimitive",
  function () {
    let scene;

    let ellipsoid;
    let rectangle;

    let depthColor;
    let boxColor;

    let boxInstance;
    let primitive;
    let globePrimitive;
    let tilesetPrimitive;
    let reusableGlobePrimitive;
    let reusableTilesetPrimitive;

    function createPrimitive(rectangle, pass) {
      let renderState;
      if (pass === Pass.CESIUM_3D_TILE) {
        renderState = RenderState.fromCache({
          stencilTest: StencilConstants.setCesium3DTileBit(),
          stencilMask: StencilConstants.CESIUM_3D_TILE_MASK,
          depthTest: {
            enabled: true,
          },
        });
      }
      const depthColorAttribute = ColorGeometryInstanceAttribute.fromColor(
        new Color(0.0, 0.0, 1.0, 1.0),
      );
      depthColor = depthColorAttribute.value;
      return new Primitive({
        geometryInstances: new GeometryInstance({
          geometry: new RectangleGeometry({
            ellipsoid: Ellipsoid.WGS84,
            rectangle: rectangle,
          }),
          id: "depth rectangle",
          attributes: {
            color: depthColorAttribute,
          },
        }),
        appearance: new PerInstanceColorAppearance({
          translucent: false,
          flat: true,
          renderState: renderState,
        }),
        asynchronous: false,
      });
    }

    function MockPrimitive(primitive, pass) {
      this._primitive = primitive;
      this._pass = pass;
      this.show = true;
    }

    MockPrimitive.prototype.update = function (frameState) {
      if (!this.show) {
        return;
      }

      const commandList = frameState.commandList;
      const startLength = commandList.length;
      this._primitive.update(frameState);

      for (let i = startLength; i < commandList.length; ++i) {
        const command = commandList[i];
        command.pass = this._pass;
      }
    };

    MockPrimitive.prototype.isDestroyed = function () {
      return false;
    };

    MockPrimitive.prototype.destroy = function () {
      return destroyObject(this);
    };

    beforeAll(async function () {
      scene = await createWebGPUScene();
      scene.postProcessStages.fxaa.enabled = false;

      ellipsoid = Ellipsoid.WGS84;

      rectangle = Rectangle.fromDegrees(-75.0, 25.0, -70.0, 30.0);
      reusableGlobePrimitive = createPrimitive(rectangle, Pass.GLOBE);
      reusableTilesetPrimitive = createPrimitive(
        rectangle,
        Pass.CESIUM_3D_TILE,
      );
    });

    afterAll(function () {
      reusableGlobePrimitive.destroy();
      reusableTilesetPrimitive.destroy();
      scene.destroyForSpecs();
    });

    beforeEach(function () {
      scene.morphTo3D(0);

      // wrap rectangle primitive so it gets executed during the globe pass and 3D Tiles pass to lay down depth
      globePrimitive = new MockPrimitive(reusableGlobePrimitive, Pass.GLOBE);
      tilesetPrimitive = new MockPrimitive(
        reusableTilesetPrimitive,
        Pass.CESIUM_3D_TILE,
      );

      const center = Rectangle.center(rectangle);
      const origin = ellipsoid.cartographicToCartesian(center);
      const modelMatrix = FixedFrameTransforms.eastNorthUpToFixedFrame(origin);

      const dimensions = new Cartesian3(1000000.0, 1000000.0, 1000000.0);

      const boxColorAttribute = ColorGeometryInstanceAttribute.fromColor(
        new Color(1.0, 1.0, 0.0, 1.0),
      );
      boxColor = boxColorAttribute.value;
      boxInstance = new GeometryInstance({
        geometry: BoxGeometry.fromDimensions({
          dimensions: dimensions,
        }),
        modelMatrix: modelMatrix,
        id: "box",
        attributes: {
          color: boxColorAttribute,
        },
      });
    });

    afterEach(function () {
      scene.msaaSamples = 1;
      scene.invertClassification = false;
      scene.primitives.removeAll();
      primitive = primitive && !primitive.isDestroyed() && primitive.destroy();
      globePrimitive =
        globePrimitive &&
        !globePrimitive.isDestroyed() &&
        globePrimitive.destroy();
      tilesetPrimitive =
        tilesetPrimitive &&
        !tilesetPrimitive.isDestroyed() &&
        tilesetPrimitive.destroy();
    });

    it("default constructs", function () {
      primitive = new ClassificationPrimitive();
      expect(primitive.geometryInstances).not.toBeDefined();
      expect(primitive.show).toEqual(true);
      expect(primitive.vertexCacheOptimize).toEqual(false);
      expect(primitive.interleave).toEqual(false);
      expect(primitive.compressVertices).toEqual(true);
      expect(primitive.releaseGeometryInstances).toEqual(true);
      expect(primitive.allowPicking).toEqual(true);
      expect(primitive.asynchronous).toEqual(true);
      expect(primitive.debugShowBoundingVolume).toEqual(false);
      expect(primitive.debugShowShadowVolume).toEqual(false);
    });

    it("constructs with options", function () {
      const geometryInstances = [];

      primitive = new ClassificationPrimitive({
        geometryInstances: geometryInstances,
        show: false,
        vertexCacheOptimize: true,
        interleave: true,
        compressVertices: false,
        releaseGeometryInstances: false,
        allowPicking: false,
        asynchronous: false,
        debugShowBoundingVolume: true,
        debugShowShadowVolume: true,
      });

      expect(primitive.geometryInstances).toEqual(geometryInstances);
      expect(primitive.show).toEqual(false);
      expect(primitive.vertexCacheOptimize).toEqual(true);
      expect(primitive.interleave).toEqual(true);
      expect(primitive.compressVertices).toEqual(false);
      expect(primitive.releaseGeometryInstances).toEqual(false);
      expect(primitive.allowPicking).toEqual(false);
      expect(primitive.asynchronous).toEqual(false);
      expect(primitive.debugShowBoundingVolume).toEqual(true);
      expect(primitive.debugShowShadowVolume).toEqual(true);
    });

    it("releases geometry instances when releaseGeometryInstances is true", function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: boxInstance,
        releaseGeometryInstances: true,
        asynchronous: false,
      });

      expect(primitive.geometryInstances).toBeDefined();
      scene.primitives.add(primitive);
      scene.renderForSpecs();
      expect(primitive.geometryInstances).not.toBeDefined();
    });

    it("does not release geometry instances when releaseGeometryInstances is false", function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: boxInstance,
        releaseGeometryInstances: false,
        asynchronous: false,
      });

      expect(primitive.geometryInstances).toBeDefined();
      scene.primitives.add(primitive);
      scene.renderForSpecs();
      expect(primitive.geometryInstances).toBeDefined();
    });

    it("does not render when geometryInstances is undefined", function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: undefined,
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });

      scene.primitives.add(primitive);
      scene.renderForSpecs();
      expect(scene.frameState.commandList.length).toEqual(0);
    });

    it("does not render when show is false", function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: boxInstance,
        asynchronous: false,
      });

      scene.primitives.add(primitive);
      scene.renderForSpecs();
      expect(scene.frameState.commandList.length).toBeGreaterThan(0);

      primitive.show = false;
      scene.renderForSpecs();
      expect(scene.frameState.commandList.length).toEqual(0);
    });

    it("becomes ready when show is false", function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = scene.primitives.add(
        new ClassificationPrimitive({
          geometryInstances: boxInstance,
        }),
      );
      primitive.show = false;

      return pollToPromise(function () {
        scene.renderForSpecs();
        return primitive.ready;
      }).then(function () {
        expect(primitive.ready).toEqual(true);
      });
    });

    it("does not render other than for the color or pick pass", async function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: boxInstance,
        asynchronous: false,
      });

      const frameState = scene.frameState;
      frameState.passes.render = false;
      frameState.passes.pick = false;

      primitive.update(frameState);
      expect(frameState.commandList.length).toEqual(0);
    });

    async function expectRender(color) {
      expectWebGPUPixels(await readWebGPUScenePixels(scene), color);
    }

    async function expectRenderBlank() {
      {
        const rgba = Array.from(await readWebGPUScenePixels(scene));
        expect(rgba).not.toEqual([0, 0, 0, 255]);
        expect(rgba[0]).toEqual(0);
      }
    }

    async function verifyClassificationPrimitiveRender(primitive, color) {
      scene.camera.setView({ destination: rectangle });

      scene.primitives.add(globePrimitive);
      scene.primitives.add(tilesetPrimitive);

      await expectRenderBlank();

      scene.primitives.add(primitive);

      primitive.classificationType = ClassificationType.BOTH;
      globePrimitive.show = false;
      tilesetPrimitive.show = true;
      await expectRender(color);
      globePrimitive.show = true;
      tilesetPrimitive.show = false;
      await expectRender(color);

      primitive.classificationType = ClassificationType.CESIUM_3D_TILE;
      globePrimitive.show = false;
      tilesetPrimitive.show = true;
      await expectRender(color);
      globePrimitive.show = true;
      tilesetPrimitive.show = false;
      await expectRenderBlank();

      primitive.classificationType = ClassificationType.TERRAIN;
      globePrimitive.show = false;
      tilesetPrimitive.show = true;
      await expectRenderBlank();
      globePrimitive.show = true;
      tilesetPrimitive.show = false;
      await expectRender(color);

      globePrimitive.show = true;
      tilesetPrimitive.show = true;
    }

    it("renders in 3D", async function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: boxInstance,
        asynchronous: false,
      });

      await verifyClassificationPrimitiveRender(primitive, boxColor);
    });

    it("renders in Columbus view when scene3DOnly is false", async function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: boxInstance,
        asynchronous: false,
      });

      scene.morphToColumbusView(0);
      await verifyClassificationPrimitiveRender(primitive, boxColor);
    });

    it("renders in 2D when scene3DOnly is false", async function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: boxInstance,
        asynchronous: false,
      });

      scene.morphTo2D(0);
      await verifyClassificationPrimitiveRender(primitive, boxColor);
    });

    it("renders batched instances", async function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      const neCarto = Rectangle.northeast(rectangle);
      const nwCarto = Rectangle.northwest(rectangle);

      const ne = ellipsoid.cartographicToCartesian(neCarto);
      const nw = ellipsoid.cartographicToCartesian(nwCarto);

      const direction = Cartesian3.subtract(ne, nw, new Cartesian3());
      const distance = Cartesian3.magnitude(direction) * 0.25;
      Cartesian3.normalize(direction, direction);
      Cartesian3.multiplyByScalar(direction, distance, direction);

      const center = Rectangle.center(rectangle);
      const origin = ellipsoid.cartographicToCartesian(center);

      const origin1 = Cartesian3.add(origin, direction, new Cartesian3());
      let modelMatrix = FixedFrameTransforms.eastNorthUpToFixedFrame(origin1);

      const dimensions = new Cartesian3(500000.0, 1000000.0, 1000000.0);

      const boxColorAttribute = ColorGeometryInstanceAttribute.fromColor(
        new Color(0.0, 1.0, 1.0, 1.0),
      );
      const boxInstance1 = new GeometryInstance({
        geometry: BoxGeometry.fromDimensions({
          dimensions: dimensions,
        }),
        modelMatrix: modelMatrix,
        id: "box1",
        attributes: {
          color: boxColorAttribute,
        },
      });

      Cartesian3.negate(direction, direction);
      const origin2 = Cartesian3.add(origin, direction, new Cartesian3());
      modelMatrix = FixedFrameTransforms.eastNorthUpToFixedFrame(origin2);

      const boxInstance2 = new GeometryInstance({
        geometry: BoxGeometry.fromDimensions({
          dimensions: dimensions,
        }),
        modelMatrix: modelMatrix,
        id: "box2",
        attributes: {
          color: boxColorAttribute,
        },
      });

      primitive = new ClassificationPrimitive({
        geometryInstances: [boxInstance1, boxInstance2],
        asynchronous: false,
      });
      await verifyClassificationPrimitiveRender(
        primitive,
        boxColorAttribute.value,
      );
    });

    it("renders with invert classification and an opaque color", async function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      scene.invertClassification = true;
      scene.invertClassificationColor = new Color(0.25, 0.25, 0.25, 1.0);

      boxInstance.attributes.show = new ShowGeometryInstanceAttribute(true);

      primitive = new ClassificationPrimitive({
        geometryInstances: boxInstance,
        asynchronous: false,
      });

      scene.camera.setView({ destination: rectangle });

      const invertedColor = new Array(4);
      invertedColor[0] = Color.floatToByte(
        Color.byteToFloat(depthColor[0]) * scene.invertClassificationColor.red,
      );
      invertedColor[1] = Color.floatToByte(
        Color.byteToFloat(depthColor[1]) *
          scene.invertClassificationColor.green,
      );
      invertedColor[2] = Color.floatToByte(
        Color.byteToFloat(depthColor[2]) * scene.invertClassificationColor.blue,
      );
      invertedColor[3] = 255;

      scene.primitives.add(tilesetPrimitive);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), invertedColor);

      scene.primitives.add(primitive);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), boxColor);

      primitive.getGeometryInstanceAttributes("box").show = [0];
      expectWebGPUPixels(await readWebGPUScenePixels(scene), depthColor);

      scene.invertClassification = false;
    });

    function testTranslucentInvertClassification(samples) {
      it(`renders translucent invert classification with ${samples} samples`, async function () {
        if (!ClassificationPrimitive.isSupported(scene)) {
          return;
        }

        if (
          !InvertClassification.isTranslucencySupported(scene.context) ||
          (samples > 1 && !scene.context.msaa)
        ) {
          return;
        }

        scene.msaaSamples = samples;
        scene.invertClassification = true;
        scene.invertClassificationColor = new Color(0.25, 0.25, 0.25, 0.25);

        boxInstance.attributes.show = new ShowGeometryInstanceAttribute(true);

        primitive = new ClassificationPrimitive({
          geometryInstances: boxInstance,
          asynchronous: false,
        });

        scene.camera.setView({ destination: rectangle });

        const invertedColor = new Array(4);
        invertedColor[0] = Color.floatToByte(
          Color.byteToFloat(depthColor[0]) *
            scene.invertClassificationColor.red *
            scene.invertClassificationColor.alpha,
        );
        invertedColor[1] = Color.floatToByte(
          Color.byteToFloat(depthColor[1]) *
            scene.invertClassificationColor.green *
            scene.invertClassificationColor.alpha,
        );
        invertedColor[2] = Color.floatToByte(
          Color.byteToFloat(depthColor[2]) *
            scene.invertClassificationColor.blue *
            scene.invertClassificationColor.alpha,
        );
        invertedColor[3] = 255;

        scene.primitives.add(tilesetPrimitive);
        expectWebGPUPixels(await readWebGPUScenePixels(scene), invertedColor);

        scene.primitives.add(primitive);
        expectWebGPUPixels(await readWebGPUScenePixels(scene), boxColor);

        primitive.getGeometryInstanceAttributes("box").show = [0];
        expectWebGPUPixels(await readWebGPUScenePixels(scene), depthColor);

        scene.invertClassification = false;
      });
    }

    testTranslucentInvertClassification(1);
    testTranslucentInvertClassification(4);

    it("renders bounding volume with debugShowBoundingVolume", async function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: boxInstance,
        asynchronous: false,
        debugShowBoundingVolume: true,
      });

      scene.primitives.add(primitive);
      scene.camera.setView({ destination: rectangle });
      {
        const rgba = Array.from(await readWebGPUScenePixels(scene));
        expect(rgba[1]).toBeGreaterThanOrEqual(0);
        expect(rgba[1]).toBeGreaterThanOrEqual(0);
        expect(rgba[2]).toBeGreaterThanOrEqual(0);
        expect(rgba[3]).toEqual(255);
      }
    });

    it("renders shadow volume with debugShowShadowVolume", async function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: boxInstance,
        asynchronous: false,
        debugShowShadowVolume: true,
      });

      scene.primitives.add(primitive);
      scene.camera.setView({ destination: rectangle });
      {
        const rgba = Array.from(await readWebGPUScenePixels(scene));
        expect(rgba[1]).toBeGreaterThanOrEqual(0);
        expect(rgba[1]).toBeGreaterThanOrEqual(0);
        expect(rgba[2]).toBeGreaterThanOrEqual(0);
        expect(rgba[3]).toEqual(255);
      }
    });

    it("get per instance attributes", async function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: boxInstance,
        asynchronous: false,
      });

      await verifyClassificationPrimitiveRender(primitive, boxColor);

      const attributes = primitive.getGeometryInstanceAttributes("box");
      expect(attributes.color).toBeDefined();
    });

    it("modify color instance attribute", async function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: boxInstance,
        asynchronous: false,
      });

      await verifyClassificationPrimitiveRender(primitive, boxColor);

      scene.primitives.destroyPrimitives = false;
      scene.primitives.removeAll();
      scene.primitives.destroyPrimitives = true;

      scene.primitives.destroyPrimitives = false;
      scene.primitives.removeAll();
      scene.primitives.destroyPrimitives = true;

      const newColor = [255, 255, 255, 255];
      const attributes = primitive.getGeometryInstanceAttributes("box");
      expect(attributes.color).toBeDefined();
      attributes.color = newColor;

      await verifyClassificationPrimitiveRender(primitive, newColor);
    });

    it("modify show instance attribute", async function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      boxInstance.attributes.show = new ShowGeometryInstanceAttribute(true);

      primitive = new ClassificationPrimitive({
        geometryInstances: boxInstance,
        asynchronous: false,
      });

      await verifyClassificationPrimitiveRender(primitive, boxColor);

      scene.primitives.destroyPrimitives = false;
      scene.primitives.removeAll();
      scene.primitives.destroyPrimitives = true;

      scene.primitives.destroyPrimitives = false;
      scene.primitives.removeAll();
      scene.primitives.destroyPrimitives = true;

      const attributes = primitive.getGeometryInstanceAttributes("box");
      expect(attributes.show).toBeDefined();
      attributes.show = [0];

      await verifyClassificationPrimitiveRender(primitive, depthColor);
    });

    it("get bounding sphere from per instance attribute", async function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: boxInstance,
        asynchronous: false,
      });

      await verifyClassificationPrimitiveRender(primitive, boxColor);

      const attributes = primitive.getGeometryInstanceAttributes("box");
      expect(attributes.boundingSphere).toBeDefined();
    });

    it("getGeometryInstanceAttributes returns same object each time", async function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: boxInstance,
        asynchronous: false,
      });

      await verifyClassificationPrimitiveRender(primitive, boxColor);

      const attributes = primitive.getGeometryInstanceAttributes("box");
      const attributes2 = primitive.getGeometryInstanceAttributes("box");
      expect(attributes).toBe(attributes2);
    });

    it("picking", async function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: boxInstance,
        asynchronous: false,
      });

      await verifyClassificationPrimitiveRender(primitive, boxColor);

      {
        const result = await scene.pickAsync(Cartesian2.ZERO);
        expect(result.id).toEqual("box");
      }
    });

    it("drill picking", async function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: boxInstance,
        asynchronous: false,
      });

      await verifyClassificationPrimitiveRender(primitive, boxColor);

      {
        const pickedObjects = await scene.drillPick(Cartesian2.ZERO);
        expect(pickedObjects.length).toEqual(3);
        expect(pickedObjects[0].primitive).toEqual(primitive);
        expect(pickedObjects[1].primitive).toEqual(globePrimitive._primitive);
        expect(pickedObjects[2].primitive).toEqual(tilesetPrimitive._primitive);
      }
    });

    it("does not pick when allowPicking is false", async function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: boxInstance,
        allowPicking: false,
        asynchronous: false,
      });

      await verifyClassificationPrimitiveRender(primitive, boxColor);

      const picked = await scene.pickAsync(Cartesian2.ZERO);
      expect(picked?.primitive).toBe(globePrimitive._primitive);
    });

    it("internally invalid asynchronous geometry resolves promise and sets ready", async function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: new GeometryInstance({
          geometry: PolygonGeometry.fromPositions({
            positions: [],
          }),
          attributes: {
            color: ColorGeometryInstanceAttribute.fromColor(Color.RED),
          },
        }),
        compressVertices: false,
      });

      scene.primitives.add(primitive);

      await pollToPromise(function () {
        scene.renderForSpecs();
        return primitive.ready;
      });

      expect(primitive.ready).toBe(true);
    });

    it("internally invalid synchronous geometry resolves promise and sets ready", async function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: new GeometryInstance({
          geometry: PolygonGeometry.fromPositions({
            positions: [],
          }),
          attributes: {
            color: ColorGeometryInstanceAttribute.fromColor(Color.RED),
          },
        }),
        asynchronous: false,
        compressVertices: false,
      });

      scene.primitives.add(primitive);
      await pollToPromise(function () {
        scene.renderForSpecs();
        return primitive.ready;
      });

      expect(primitive.ready).toBe(true);
    });

    it("update throws when batched instance colors are different and no culling attributes are provided", function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      const neCarto = Rectangle.northeast(rectangle);
      const nwCarto = Rectangle.northwest(rectangle);

      const ne = ellipsoid.cartographicToCartesian(neCarto);
      const nw = ellipsoid.cartographicToCartesian(nwCarto);

      const direction = Cartesian3.subtract(ne, nw, new Cartesian3());
      const distance = Cartesian3.magnitude(direction) * 0.25;
      Cartesian3.normalize(direction, direction);
      Cartesian3.multiplyByScalar(direction, distance, direction);

      const center = Rectangle.center(rectangle);
      const origin = ellipsoid.cartographicToCartesian(center);

      const origin1 = Cartesian3.add(origin, direction, new Cartesian3());
      let modelMatrix = FixedFrameTransforms.eastNorthUpToFixedFrame(origin1);

      const dimensions = new Cartesian3(500000.0, 1000000.0, 1000000.0);

      const boxInstance1 = new GeometryInstance({
        geometry: BoxGeometry.fromDimensions({
          dimensions: dimensions,
        }),
        modelMatrix: modelMatrix,
        id: "box1",
        attributes: {
          color: ColorGeometryInstanceAttribute.fromColor(
            new Color(0.0, 1.0, 1.0, 1.0),
          ),
        },
      });

      Cartesian3.negate(direction, direction);
      const origin2 = Cartesian3.add(origin, direction, new Cartesian3());
      modelMatrix = FixedFrameTransforms.eastNorthUpToFixedFrame(origin2);

      const boxInstance2 = new GeometryInstance({
        geometry: BoxGeometry.fromDimensions({
          dimensions: dimensions,
        }),
        modelMatrix: modelMatrix,
        id: "box2",
        attributes: {
          color: ColorGeometryInstanceAttribute.fromColor(
            new Color(1.0, 0.0, 1.0, 1.0),
          ),
        },
      });

      primitive = new ClassificationPrimitive({
        geometryInstances: [boxInstance1, boxInstance2],
        asynchronous: false,
      });

      scene.frameState.passes.render = true;
      expect(function () {
        primitive.update(scene.frameState);
      }).toThrowDeveloperError();
    });

    it("update throws when one batched instance color is undefined", function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      const neCarto = Rectangle.northeast(rectangle);
      const nwCarto = Rectangle.northwest(rectangle);

      const ne = ellipsoid.cartographicToCartesian(neCarto);
      const nw = ellipsoid.cartographicToCartesian(nwCarto);

      const direction = Cartesian3.subtract(ne, nw, new Cartesian3());
      const distance = Cartesian3.magnitude(direction) * 0.25;
      Cartesian3.normalize(direction, direction);
      Cartesian3.multiplyByScalar(direction, distance, direction);

      const center = Rectangle.center(rectangle);
      const origin = ellipsoid.cartographicToCartesian(center);

      const origin1 = Cartesian3.add(origin, direction, new Cartesian3());
      let modelMatrix = FixedFrameTransforms.eastNorthUpToFixedFrame(origin1);

      const dimensions = new Cartesian3(500000.0, 1000000.0, 1000000.0);

      const boxInstance1 = new GeometryInstance({
        geometry: BoxGeometry.fromDimensions({
          dimensions: dimensions,
        }),
        modelMatrix: modelMatrix,
        id: "box1",
        attributes: {
          color: ColorGeometryInstanceAttribute.fromColor(
            new Color(0.0, 1.0, 1.0, 1.0),
          ),
        },
      });

      Cartesian3.negate(direction, direction);
      const origin2 = Cartesian3.add(origin, direction, new Cartesian3());
      modelMatrix = FixedFrameTransforms.eastNorthUpToFixedFrame(origin2);

      const boxInstance2 = new GeometryInstance({
        geometry: BoxGeometry.fromDimensions({
          dimensions: dimensions,
        }),
        modelMatrix: modelMatrix,
        id: "box2",
      });

      primitive = new ClassificationPrimitive({
        geometryInstances: [boxInstance1, boxInstance2],
        asynchronous: false,
      });

      scene.frameState.passes.render = true;
      expect(function () {
        primitive.update(scene.frameState);
      }).toThrowDeveloperError();
    });

    it("update throws when no batched instance colors are given for a PerInstanceColorAppearance", function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      const neCarto = Rectangle.northeast(rectangle);
      const nwCarto = Rectangle.northwest(rectangle);

      const ne = ellipsoid.cartographicToCartesian(neCarto);
      const nw = ellipsoid.cartographicToCartesian(nwCarto);

      const direction = Cartesian3.subtract(ne, nw, new Cartesian3());
      const distance = Cartesian3.magnitude(direction) * 0.25;
      Cartesian3.normalize(direction, direction);
      Cartesian3.multiplyByScalar(direction, distance, direction);

      const center = Rectangle.center(rectangle);
      const origin = ellipsoid.cartographicToCartesian(center);

      const origin1 = Cartesian3.add(origin, direction, new Cartesian3());
      const modelMatrix = FixedFrameTransforms.eastNorthUpToFixedFrame(origin1);

      const dimensions = new Cartesian3(500000.0, 1000000.0, 1000000.0);

      const boxInstance1 = new GeometryInstance({
        geometry: BoxGeometry.fromDimensions({
          dimensions: dimensions,
        }),
        modelMatrix: modelMatrix,
        id: "box1",
      });

      primitive = new ClassificationPrimitive({
        geometryInstances: [boxInstance1],
        asynchronous: false,
        appearance: new PerInstanceColorAppearance(),
      });

      scene.frameState.passes.render = true;
      expect(function () {
        primitive.update(scene.frameState);
      }).toThrowDeveloperError();
    });

    it("update throws when the given Appearance is incompatible with the geometry instance attributes", function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: [boxInstance],
        asynchronous: false,
        appearance: new MaterialAppearance(),
      });

      scene.frameState.passes.render = true;
      expect(function () {
        primitive.update(scene.frameState);
      }).toThrowDeveloperError();
    });

    it("update throws when an incompatible Appearance is set", async function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: [boxInstance],
        asynchronous: false,
        appearance: new PerInstanceColorAppearance(),
      });

      scene.camera.setView({ destination: rectangle });
      scene.primitives.add(globePrimitive);
      {
        const rgba = Array.from(await readWebGPUScenePixels(scene));
        expect(rgba).not.toEqual([0, 0, 0, 255]);
        expect(rgba[0]).toEqual(0);
      }

      scene.primitives.add(primitive);
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 255, 0, 255],
      );

      // become incompatible
      primitive.appearance = new MaterialAppearance();

      scene.frameState.passes.render = true;
      expect(function () {
        primitive.update(scene.frameState);
      }).toThrowDeveloperError();
    });

    it("setting per instance attribute throws when value is undefined", async function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: boxInstance,
        asynchronous: false,
      });

      await verifyClassificationPrimitiveRender(primitive, boxColor);

      const attributes = primitive.getGeometryInstanceAttributes("box");

      expect(function () {
        attributes.color = undefined;
      }).toThrowDeveloperError();
    });

    it("can disable picking when asynchronous", function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: boxInstance,
        asynchronous: true,
        allowPicking: false,
      });

      scene.primitives.add(primitive);

      return pollToPromise(function () {
        scene.renderForSpecs();
        return primitive.ready;
      }).then(function () {
        const attributes = primitive.getGeometryInstanceAttributes("box");
        expect(function () {
          attributes.color = undefined;
        }).toThrowDeveloperError();
      });
    });

    it("getGeometryInstanceAttributes throws without id", async function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: boxInstance,
        asynchronous: false,
      });

      await verifyClassificationPrimitiveRender(primitive, boxColor);

      expect(function () {
        primitive.getGeometryInstanceAttributes();
      }).toThrowDeveloperError();
    });

    it("getGeometryInstanceAttributes throws if update was not called", function () {
      primitive = new ClassificationPrimitive({
        geometryInstances: boxInstance,
        asynchronous: false,
      });

      expect(function () {
        primitive.getGeometryInstanceAttributes("box");
      }).toThrowDeveloperError();
    });

    it("getGeometryInstanceAttributes returns undefined if id does not exist", async function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: boxInstance,
        asynchronous: false,
      });

      await verifyClassificationPrimitiveRender(primitive, boxColor);

      expect(
        primitive.getGeometryInstanceAttributes("unknown"),
      ).not.toBeDefined();
    });

    it("isDestroyed", function () {
      primitive = new ClassificationPrimitive();
      expect(primitive.isDestroyed()).toEqual(false);
      primitive.destroy();
      expect(primitive.isDestroyed()).toEqual(true);
    });

    it("renders when using asynchronous pipeline", async function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: boxInstance,
      });

      scene.primitives.add(primitive);

      return pollToPromise(function () {
        scene.renderForSpecs();
        return primitive.ready;
      }).then(async function () {
        // verifyClassificationPrimitiveRender adds the primitive, so remove it to avoid being added twice.
        scene.primitives.destroyPrimitives = false;
        scene.primitives.removeAll();
        scene.primitives.destroyPrimitives = true;

        await verifyClassificationPrimitiveRender(primitive, boxColor);
      });
    });

    it("destroy before asynchronous pipeline is complete", function () {
      if (!ClassificationPrimitive.isSupported(scene)) {
        return;
      }

      primitive = new ClassificationPrimitive({
        geometryInstances: boxInstance,
      });

      scene.primitives.add(primitive);

      scene.renderForSpecs();
      primitive.destroy();
      expect(primitive.isDestroyed()).toEqual(true);

      // The primitive has already been destroyed, so remove it from the scene so it doesn't get destroyed again.
      scene.primitives.destroyPrimitives = false;
      scene.primitives.removeAll();
      scene.primitives.destroyPrimitives = true;
    });
  },
  "WebGL",
);
