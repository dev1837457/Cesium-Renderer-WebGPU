import {
  Cartesian3,
  Color,
  ColorGeometryInstanceAttribute,
  FixedFrameTransforms,
  GeometryInstance,
  Math as CesiumMath,
  PerspectiveFrustum,
  Rectangle,
  RectangleGeometry,
} from "@cesium/core";
import {
  Resource,
  BillboardCollection,
  Globe,
  HorizontalOrigin,
  LabelCollection,
  Material,
  PerInstanceColorAppearance,
  PolylineCollection,
  Primitive,
  SceneMode,
  VerticalOrigin,
} from "../../index.js";
import createScene from "../../../../Specs/createScene.js";
import pollToPromise from "../../../../Specs/pollToPromise.js";

describe(
  "Scene/PrimitiveCulling",
  function () {
    let scene;
    const rectangle = Rectangle.fromDegrees(-100.0, 30.0, -93.0, 37.0);
    let primitive;
    let greenImage;

    beforeAll(function () {
      scene = createScene();
      scene.primitives.destroyPrimitives = false;

      return Resource.fetchImage("./Data/Images/Green.png").then(
        function (image) {
          greenImage = image;
        },
      );
    });

    afterAll(function () {
      scene.destroyForSpecs();
    });

    beforeEach(function () {
      scene.morphTo3D(0.0);

      const camera = scene.camera;
      camera.frustum = new PerspectiveFrustum();
      camera.frustum.aspectRatio =
        scene.drawingBufferWidth / scene.drawingBufferHeight;
      camera.frustum.fov = CesiumMath.toRadians(60.0);
    });

    afterEach(function () {
      scene.primitives.removeAll();
      primitive = primitive && primitive.destroy();
    });

    async function testCull(primitive) {
      scene.camera.setView({
        destination: rectangle,
      });

      await expectAsync(Promise.resolve(scene)).toRender([0, 0, 0, 255]);
      scene.primitives.add(primitive);

      await expectAsync(Promise.resolve(scene)).notToRender([0, 0, 0, 255]);

      if (scene.mode !== SceneMode.SCENE2D) {
        // move the camera through the rectangle so that is behind the view frustum
        scene.camera.moveForward(100000000.0);
        await expectAsync(Promise.resolve(scene)).toRender([0, 0, 0, 255]);
      }
    }

    async function testCullIn3D(primitive) {
      scene.mode = SceneMode.SCENE3D;
      await testCull(primitive);
    }

    async function testCullInColumbusView(primitive) {
      scene.mode = SceneMode.COLUMBUS_VIEW;
      await testCull(primitive);
    }

    async function testCullIn2D(primitive) {
      scene.mode = SceneMode.SCENE2D;
      await testCull(primitive);
    }

    async function testOcclusionCull(primitive) {
      scene.mode = SceneMode.SCENE3D;
      scene.camera.setView({
        destination: rectangle,
      });

      await expectAsync(Promise.resolve(scene)).toRender([0, 0, 0, 255]);
      scene.primitives.add(primitive);

      await expectAsync(Promise.resolve(scene)).notToRender([0, 0, 0, 255]);

      // create the globe; it should occlude the primitive
      scene.globe = new Globe();

      await expectAsync(Promise.resolve(scene)).toRender([0, 0, 0, 255]);

      scene.globe = undefined;
    }

    function createPrimitive(height) {
      height = height ?? 0;
      const primitive = new Primitive({
        geometryInstances: new GeometryInstance({
          geometry: new RectangleGeometry({
            rectangle: rectangle,
            vertexFormat: PerInstanceColorAppearance.VERTEX_FORMAT,
            height: height,
          }),
          attributes: {
            color: ColorGeometryInstanceAttribute.fromColor(Color.RED),
          },
        }),
        appearance: new PerInstanceColorAppearance(),
        asynchronous: false,
      });
      return primitive;
    }

    it("frustum culls polygon in 3D", async function () {
      primitive = createPrimitive();
      await testCullIn3D(primitive);
    });

    it("frustum culls polygon in Columbus view", async function () {
      primitive = createPrimitive();
      await testCullInColumbusView(primitive);
    });

    it("frustum culls polygon in 2D", async function () {
      primitive = createPrimitive();
      await testCullIn2D(primitive);
    });

    it("polygon occlusion", async function () {
      primitive = createPrimitive(-1000000.0);
      await testOcclusionCull(primitive);
    });

    function allLabelsReady(labels) {
      // render until all labels have been updated
      return pollToPromise(function () {
        scene.renderForSpecs();
        return labels.ready;
      });
    }

    function createLabels(height) {
      height = height ?? 0;
      const labels = new LabelCollection();
      const center = Cartesian3.fromDegrees(-96.5, 33.5, height);
      labels.modelMatrix = FixedFrameTransforms.eastNorthUpToFixedFrame(center);
      labels.add({
        position: Cartesian3.ZERO,
        text: "X",
        horizontalOrigin: HorizontalOrigin.CENTER,
        verticalOrigin: VerticalOrigin.CENTER,
      });
      return labels;
    }

    async function testLabelsCull(labels, occulude) {
      scene.camera.setView({
        destination: rectangle,
      });

      await expectAsync(Promise.resolve(scene)).toRender([0, 0, 0, 255]);
      scene.primitives.add(labels);

      return allLabelsReady(labels).then(async function () {
        await expectAsync(Promise.resolve(scene)).notToRender([0, 0, 0, 255]);

        if (occulude) {
          // create the globe; it should occlude the primitive
          scene.globe = new Globe();
          await expectAsync(Promise.resolve(scene)).toRender([0, 0, 0, 255]);
          scene.globe = undefined;
          return;
        }

        if (scene.mode !== SceneMode.SCENE2D) {
          // move the camera through the rectangle so that is behind the view frustum
          scene.camera.moveForward(100000000.0);
          await expectAsync(Promise.resolve(scene)).toRender([0, 0, 0, 255]);
        }
      });
    }

    it("frustum culls labels in 3D", async function () {
      primitive = createLabels();
      scene.mode = SceneMode.SCENE3D;
      return await testLabelsCull(primitive);
    });

    it("frustum culls labels in Columbus view", async function () {
      primitive = createLabels();
      scene.mode = SceneMode.COLUMBUS_VIEW;
      return await testLabelsCull(primitive);
    });

    it("frustum culls labels in 2D", async function () {
      primitive = createLabels();
      scene.mode = SceneMode.SCENE2D;
      return await testLabelsCull(primitive);
    });

    it("label occlusion", async function () {
      primitive = createLabels(-1000000.0);
      scene.mode = SceneMode.SCENE3D;
      return await testLabelsCull(primitive, true);
    });

    function createBillboard(height) {
      height = height ?? 0;
      const billboards = new BillboardCollection();
      billboards.add({
        position: Cartesian3.fromDegrees(-96.5, 33.5, height),
        image: greenImage,
      });
      return billboards;
    }

    async function testBillboardsCull(billboards, occulude) {
      scene.camera.setView({
        destination: rectangle,
      });

      await expectAsync(Promise.resolve(scene)).toRender([0, 0, 0, 255]);
      scene.primitives.add(billboards);

      return pollToPromise(function () {
        scene.renderForSpecs();
        return billboards.get(0).ready;
      }).then(async function () {
        await expectAsync(Promise.resolve(scene)).notToRender([0, 0, 0, 255]);

        if (occulude) {
          // create the globe; it should occlude the primitive
          scene.globe = new Globe();
          await expectAsync(Promise.resolve(scene)).toRender([0, 0, 0, 255]);
          scene.globe = undefined;
          return;
        }

        if (scene.mode !== SceneMode.SCENE2D) {
          // move the camera through the rectangle so that is behind the view frustum
          scene.camera.moveForward(100000000.0);
          await expectAsync(Promise.resolve(scene)).toRender([0, 0, 0, 255]);
        }
      });
    }

    it("frustum culls billboards in 3D", async function () {
      primitive = createBillboard();
      scene.mode = SceneMode.SCENE3D;
      return await testBillboardsCull(primitive);
    });

    it("frustum culls billboards in Columbus view", async function () {
      primitive = createBillboard();
      scene.mode = SceneMode.COLUMBUS_VIEW;
      return await testBillboardsCull(primitive);
    });

    it("frustum culls billboards in 2D", async function () {
      primitive = createBillboard();
      scene.mode = SceneMode.SCENE2D;
      return await testBillboardsCull(primitive);
    });

    it("billboard occlusion", async function () {
      primitive = createBillboard(-1000000.0);
      scene.mode = SceneMode.SCENE3D;
      return await testBillboardsCull(primitive, true);
    });

    function createPolylines(height) {
      height = height ?? 0;
      const material = Material.fromType("Color");
      material.translucent = false;

      const polylines = new PolylineCollection();
      polylines.add({
        positions: Cartesian3.fromDegreesArrayHeights([
          -100.0,
          30.0,
          height,
          -93.0,
          37.0,
          height,
        ]),
        material: material,
      });
      return polylines;
    }

    it("frustum culls polylines in 3D", async function () {
      primitive = createPolylines();
      await testCullIn3D(primitive);
    });

    it("frustum culls polylines in Columbus view", async function () {
      primitive = createPolylines();
      await testCullInColumbusView(primitive);
    });

    it("frustum culls polylines in 2D", async function () {
      primitive = createPolylines();
      await testCullIn2D(primitive);
    });

    it("polyline occlusion", async function () {
      primitive = createPolylines(-1000000.0);
      await testOcclusionCull(primitive);
    });
  },
  "WebGL",
);
