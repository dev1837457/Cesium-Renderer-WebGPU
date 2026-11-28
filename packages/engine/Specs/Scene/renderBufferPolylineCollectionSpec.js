import {
  Cartesian2,
  Cartesian3,
  Color,
  ComponentDatatype,
  Matrix4,
} from "@cesium/core";
import {
  BlendOption,
  BufferPolyline,
  BufferPolylineCollection,
  BufferPolylineMaterial,
  Camera,
  HeightReference,
  SceneMode,
} from "../../index.js";
import { createWebGPUScene } from "../../../../Specs/createScene.js";
import {
  expectWebGPUPixels,
  readWebGPUScenePixels,
} from "../../../../Specs/webgpu.js";

describe(
  "Scene/renderBufferPolylineCollection",
  () => {
    let scene;
    let collection;

    beforeAll(async function () {
      scene = await createWebGPUScene();
      scene.primitives.destroyPrimitives = false;
    });

    afterAll(function () {
      scene?.destroyForSpecs();
    });

    beforeEach(function () {
      scene.mode = SceneMode.SCENE3D;
      scene.camera = new Camera(scene);
    });

    afterEach(function () {
      scene?.primitives.removeAll();
      collection?.destroy();
      collection = undefined;
    });

    it("renders polylines", async function () {
      collection = new BufferPolylineCollection({
        positionDatatype: ComponentDatatype.INT,
        blendOption: BlendOption.OPAQUE,
      });

      const line = new BufferPolyline();
      const positions = new Int32Array([0, -1000000, 0, 0, +1000000, 0]);
      collection.add({ positions }, line);

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(collection);
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 255, 255, 255],
      );
    });

    it("renders polylines after blendOption changes", async function () {
      collection = new BufferPolylineCollection({
        positionDatatype: ComponentDatatype.INT,
        blendOption: BlendOption.OPAQUE,
      });

      const line = new BufferPolyline();
      const positions = new Int32Array([0, -1000000, 0, 0, +1000000, 0]);
      const material = new BufferPolylineMaterial({
        color: Color.RED.withAlpha(0.5),
      });
      collection.add({ positions, material }, line);
      scene.primitives.add(collection);

      // Blending is disabled in the opaque pass, so alpha has no effect.
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [255, 0, 0, 255]);

      collection.blendOption = BlendOption.TRANSLUCENT;
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [128, 0, 0, 255]);

      collection.blendOption = BlendOption.OPAQUE;
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [255, 0, 0, 255]);
    });

    it("does not render draped polylines", async function () {
      collection = new BufferPolylineCollection({
        positionDatatype: ComponentDatatype.INT,
        blendOption: BlendOption.OPAQUE,
        heightReference: HeightReference.CLAMP_TO_TERRAIN,
      });

      const line = new BufferPolyline();
      const positions = new Int32Array([0, -1000000, 0, 0, +1000000, 0]);
      collection.add({ positions }, line);

      scene.primitives.add(collection);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("renders polylines with color", async function () {
      collection = new BufferPolylineCollection({
        positionDatatype: ComponentDatatype.INT,
        blendOption: BlendOption.TRANSLUCENT, // override beforeEach
      });

      const line = new BufferPolyline();
      const positions = new Int32Array([0, -1000000, 0, 0, +1000000, 0]);
      const material = new BufferPolylineMaterial({ color: Color.RED });
      collection.add({ positions, material }, line);

      scene.primitives.add(collection);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [255, 0, 0, 255]);

      Color.clone(Color.GREEN, material.color);
      line.setMaterial(material);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 128, 0, 255]);

      material.color.alpha = 0.5;
      line.setMaterial(material);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 64, 0, 255]);
    });

    it("renders polylines with updated positions", async function () {
      scene.camera.setView({
        destination: new Cartesian3(0, 0, 10000),
        orientation: {
          direction: new Cartesian3(0, 0, -1),
          up: Cartesian3.UNIT_Y,
        },
      });

      collection = new BufferPolylineCollection({
        positionDatatype: ComponentDatatype.INT,
        blendOption: BlendOption.OPAQUE,
      });

      const line = new BufferPolyline();
      const material = new BufferPolylineMaterial();

      const positions = new Int32Array([0, -1000000, 0, 0, +1000000, 0]);
      const positionsOutOfView = new Int32Array([
        50000, -1000000, 0, 50000, +1000000, 0,
      ]);

      Color.fromBytes(255, 0, 0, 255, material.color);
      collection.add({ positions, material }, line);

      // Use extra primitive to keep bounding volume in view, and require
      // that geometry (not just bounding volume) is updated.
      Color.fromBytes(0, 0, 255, 255, material.color);
      collection.add({ positions, material }, line);

      scene.primitives.add(collection);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [255, 0, 0, 255]);

      collection.get(0, line);
      line.setPositions(positionsOutOfView);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 255, 255]);
    });

    it("renders polylines with sort order", async function () {
      collection = new BufferPolylineCollection({
        positionDatatype: ComponentDatatype.INT,
        blendOption: BlendOption.OPAQUE,
      });

      const line = new BufferPolyline();
      const positions = new Int32Array([0, -1000000, 0, 0, +1000000, 0]);

      collection.add({ positions }, line);
      line.setMaterial(new BufferPolylineMaterial({ color: Color.RED }));

      collection.add({ positions }, line);
      line.setMaterial(new BufferPolylineMaterial({ color: Color.BLUE }));

      scene.primitives.add(collection);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [255, 0, 0, 255]);

      collection.sort((a, b) => b.featureId - a.featureId);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 255, 255]);
    });

    it("renders polylines with updated modelMatrix", async function () {
      collection = new BufferPolylineCollection({
        positionDatatype: ComponentDatatype.INT,
        blendOption: BlendOption.OPAQUE,
      });

      const line = new BufferPolyline();
      const positions = new Int32Array([0, -1000000, 0, 0, +1000000, 0]);
      collection.add({ positions }, line);

      scene.primitives.add(collection);
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 255, 255, 255],
      );

      Matrix4.fromUniformScale(0.0, collection.modelMatrix);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("does not render if empty", async function () {
      collection = new BufferPolylineCollection({
        positionDatatype: ComponentDatatype.INT,
        blendOption: BlendOption.OPAQUE,
      });

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(collection);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("does not render if collection.show = false", async function () {
      collection = new BufferPolylineCollection({
        positionDatatype: ComponentDatatype.INT,
        blendOption: BlendOption.OPAQUE,
      });

      const line = new BufferPolyline();
      const positions = new Int32Array([0, -1000000, 0, 0, +1000000, 0]);
      collection.add({ positions }, line);

      scene.primitives.add(collection);
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 255, 255, 255],
      );

      collection.show = false;
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("does not render if polyline.show = false", async function () {
      collection = new BufferPolylineCollection({
        positionDatatype: ComponentDatatype.INT,
        blendOption: BlendOption.OPAQUE,
      });

      const line = new BufferPolyline();
      const positions = new Int32Array([0, -1000000, 0, 0, +1000000, 0]);
      collection.add({ positions }, line);

      scene.primitives.add(collection);
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 255, 255, 255],
      );

      line.show = false;
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("picks polylines", async () => {
      collection = new BufferPolylineCollection({
        positionDatatype: ComponentDatatype.INT,
        allowPicking: true,
      });

      const polyline = new BufferPolyline();
      const positions = new Int32Array([0, -1000000, 0, 0, +1000000, 0]);
      collection.add({ positions }, polyline);
      collection.add({ positions }, polyline);

      scene.primitives.add(collection);

      // Polylines drawn and picked in collection order.
      expect(await scene.pickAsync(Cartesian2.ZERO)).toEqual(
        jasmine.objectContaining({ collection, index: 0 }),
      );
    });

    it("drill picks polylines", async () => {
      collection = new BufferPolylineCollection({
        positionDatatype: ComponentDatatype.INT,
        allowPicking: true,
      });

      const polyline = new BufferPolyline();
      const positions = new Int32Array([0, -1000000, 0, 0, +1000000, 0]);
      const positionsBad = new Int32Array([
        10e8, -1000000, 10e8, 10e8, +1000000, 10e8,
      ]);
      collection.add({ positions }, polyline);
      collection.add({ positions: positionsBad }, polyline);
      collection.add({ positions }, polyline);

      scene.primitives.add(collection);

      // Polylines drawn and picked in collection order.
      const results = await scene.drillPick(Cartesian2.ZERO);
      expect(results.map((result) => result.index)).toEqual([0, 2]);
    });

    it("does not pick if picking disabled", async () => {
      collection = new BufferPolylineCollection({
        positionDatatype: ComponentDatatype.INT,
        allowPicking: false,
      });

      const polyline = new BufferPolyline();
      const positions = new Int32Array([0, -1000000, 0, 0, +1000000, 0]);
      collection.add({ positions }, polyline);

      scene.primitives.add(collection);

      expect(await scene.pickAsync(Cartesian2.ZERO)).toBeUndefined();
    });

    it("does not pick if empty", async () => {
      collection = new BufferPolylineCollection({
        positionDatatype: ComponentDatatype.INT,
        allowPicking: true,
      });

      scene.primitives.add(collection);

      expect(await scene.pickAsync(Cartesian2.ZERO)).toBeUndefined();
    });

    it("does not pick if collection.show = false", async () => {
      collection = new BufferPolylineCollection({
        positionDatatype: ComponentDatatype.INT,
        allowPicking: true,
      });

      const polyline = new BufferPolyline();
      const positions = new Int32Array([0, -1000000, 0, 0, +1000000, 0]);
      collection.add({ positions }, polyline);

      scene.primitives.add(collection);

      expect(await scene.pickAsync(Cartesian2.ZERO)).toEqual(
        jasmine.objectContaining({ collection, index: 0 }),
      );

      collection.show = false;

      expect(await scene.pickAsync(Cartesian2.ZERO)).toBeUndefined();
    });

    it("does not pick if polyline.show = false", async () => {
      collection = new BufferPolylineCollection({
        positionDatatype: ComponentDatatype.INT,
        allowPicking: true,
      });

      const polyline = new BufferPolyline();
      const positions = new Int32Array([0, -1000000, 0, 0, +1000000, 0]);
      collection.add({ positions }, polyline);
      collection.add({ positions }, polyline);

      scene.primitives.add(collection);

      expect(await scene.pickAsync(Cartesian2.ZERO)).toEqual(
        jasmine.objectContaining({ collection, index: 0 }),
      );

      collection.get(0, polyline).show = false;

      expect(await scene.pickAsync(Cartesian2.ZERO)).toEqual(
        jasmine.objectContaining({ collection, index: 1 }),
      );

      collection.get(1, polyline).show = false;

      expect(await scene.pickAsync(Cartesian2.ZERO)).toBeUndefined();
    });
  },
  "WebGPU",
);
