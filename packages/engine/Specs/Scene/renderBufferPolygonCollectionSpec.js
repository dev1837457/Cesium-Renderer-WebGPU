import {
  Cartesian2,
  Cartesian3,
  Color,
  ComponentDatatype,
  Matrix4,
} from "@cesium/core";
import {
  BlendOption,
  BufferPolygon,
  BufferPolygonCollection,
  BufferPolygonMaterial,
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
  "Scene/renderBufferPolygonCollection",
  () => {
    let scene;
    let collection;

    // prettier-ignore
    const positions = new Int32Array([
      -1000, -1000, -1000,
      -1000, -1000, +2000,
      -1000, +2000, -1000,
    ]);

    // prettier-ignore
    const positionsOutOfView = new Int32Array([
      -1000, +1000, -1000,
      -1000, +1000, +2000,
      -1000, +3000, -1000,
    ]);

    const triangles = new Uint16Array([0, 1, 2]);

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
      scene.camera.position = new Cartesian3(10.0, 0.0, 0.0);
      scene.camera.direction = new Cartesian3(-1, 0, 0);
      scene.camera.up = Cartesian3.clone(Cartesian3.UNIT_Z);
    });

    afterEach(function () {
      scene?.primitives.removeAll();
      collection?.destroy();
      collection = undefined;
    });

    it("renders polygons", async function () {
      collection = new BufferPolygonCollection({
        positionDatatype: ComponentDatatype.INT,
        blendOption: BlendOption.OPAQUE,
      });

      const polygon = new BufferPolygon();
      collection.add({ positions, triangles }, polygon);

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(collection);
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 255, 255, 255],
      );
    });

    it("renders polygons after blendOption changes", async function () {
      collection = new BufferPolygonCollection({
        positionDatatype: ComponentDatatype.INT,
        blendOption: BlendOption.OPAQUE,
      });

      const polygon = new BufferPolygon();
      const material = new BufferPolygonMaterial({
        color: Color.RED.withAlpha(0.5),
      });
      collection.add({ positions, triangles, material }, polygon);
      scene.primitives.add(collection);

      // Blending is disabled in the opaque pass, so alpha has no effect.
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [255, 0, 0, 255]);

      collection.blendOption = BlendOption.TRANSLUCENT;
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [128, 0, 0, 255]);

      collection.blendOption = BlendOption.OPAQUE;
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [255, 0, 0, 255]);
    });

    it("does not render draped polygons", async function () {
      collection = new BufferPolygonCollection({
        positionDatatype: ComponentDatatype.INT,
        blendOption: BlendOption.OPAQUE,
        heightReference: HeightReference.CLAMP_TO_TERRAIN,
      });

      const polygon = new BufferPolygon();
      collection.add({ positions, triangles }, polygon);

      scene.primitives.add(collection);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("renders polygons with color", async function () {
      collection = new BufferPolygonCollection({
        positionDatatype: ComponentDatatype.INT,
        blendOption: BlendOption.TRANSLUCENT, // override beforeEach
      });

      const polygon = new BufferPolygon();
      const material = new BufferPolygonMaterial({ color: Color.RED });
      collection.add({ positions, triangles, material }, polygon);

      scene.primitives.add(collection);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [255, 0, 0, 255]);

      Color.clone(Color.GREEN, material.color);
      polygon.setMaterial(material);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 128, 0, 255]);

      material.color.alpha = 0.5;
      polygon.setMaterial(material);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 64, 0, 255]);
    });

    it("renders polygons with updated positions", async function () {
      collection = new BufferPolygonCollection({
        positionDatatype: ComponentDatatype.INT,
        blendOption: BlendOption.OPAQUE,
      });

      const polygon = new BufferPolygon();
      const material = new BufferPolygonMaterial();

      Color.fromBytes(255, 0, 0, 255, material.color);
      collection.add({ positions, triangles, material }, polygon);

      // Use extra primitive to keep bounding volume in view, and require
      // that geometry (not just bounding volume) is updated.
      Color.fromBytes(0, 0, 255, 255, material.color);
      collection.add({ positions, triangles, material }, polygon);

      scene.primitives.add(collection);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [255, 0, 0, 255]);

      collection.get(0, polygon);
      polygon.setPositions(positionsOutOfView);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 255, 255]);
    });

    it("renders polygons with sort order", async function () {
      collection = new BufferPolygonCollection({
        positionDatatype: ComponentDatatype.INT,
        blendOption: BlendOption.OPAQUE,
      });

      const polygon = new BufferPolygon();

      collection.add({ positions, triangles }, polygon);
      polygon.setMaterial(new BufferPolygonMaterial({ color: Color.RED }));

      collection.add({ positions, triangles }, polygon);
      polygon.setMaterial(new BufferPolygonMaterial({ color: Color.BLUE }));

      scene.primitives.add(collection);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [255, 0, 0, 255]);

      collection.sort((a, b) => b.featureId - a.featureId);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 255, 255]);
    });

    it("renders polygons with updated modelMatrix", async function () {
      collection = new BufferPolygonCollection({
        positionDatatype: ComponentDatatype.INT,
        blendOption: BlendOption.OPAQUE,
      });

      const polygon = new BufferPolygon();
      collection.add({ positions, triangles }, polygon);

      scene.primitives.add(collection);
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 255, 255, 255],
      );

      Matrix4.fromUniformScale(0.0, collection.modelMatrix);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("does not render if empty", async function () {
      collection = new BufferPolygonCollection({
        positionDatatype: ComponentDatatype.INT,
        blendOption: BlendOption.OPAQUE,
      });

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(collection);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("does not render if collection.show = false", async function () {
      collection = new BufferPolygonCollection({
        positionDatatype: ComponentDatatype.INT,
        blendOption: BlendOption.OPAQUE,
      });

      const polygon = new BufferPolygon();
      collection.add({ positions, triangles }, polygon);

      scene.primitives.add(collection);
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 255, 255, 255],
      );

      collection.show = false;
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("does not render if polygon.show = false", async function () {
      collection = new BufferPolygonCollection({
        positionDatatype: ComponentDatatype.INT,
        blendOption: BlendOption.OPAQUE,
      });

      const polygon = new BufferPolygon();
      collection.add({ positions, triangles }, polygon);

      scene.primitives.add(collection);
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 255, 255, 255],
      );

      polygon.show = false;
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("picks polygons", async () => {
      collection = new BufferPolygonCollection({
        positionDatatype: ComponentDatatype.INT,
        allowPicking: true,
      });

      const polygon = new BufferPolygon();
      collection.add({ positions, triangles }, polygon);
      collection.add({ positions, triangles }, polygon);

      scene.primitives.add(collection);

      // Polygons drawn and picked in collection order.
      expect(await scene.pickAsync(Cartesian2.ZERO)).toEqual(
        jasmine.objectContaining({ collection, index: 0 }),
      );
    });

    it("drill picks polygons", async () => {
      collection = new BufferPolygonCollection({
        positionDatatype: ComponentDatatype.INT,
        allowPicking: true,
      });

      const polygon = new BufferPolygon();
      const positionsBad = new Int32Array([0, 0, 0, 0, 0, 0]);
      collection.add({ positions, triangles }, polygon);
      collection.add({ positions: positionsBad }, polygon);
      collection.add({ positions, triangles }, polygon);

      scene.primitives.add(collection);

      // Polygons drawn and picked in collection order.
      const results = await scene.drillPick(Cartesian2.ZERO);
      expect(results.map((result) => result.index)).toEqual([0, 2]);
    });

    it("does not pick if picking disabled", async () => {
      collection = new BufferPolygonCollection({
        positionDatatype: ComponentDatatype.INT,
        allowPicking: false,
      });

      const polygon = new BufferPolygon();
      collection.add({ positions, triangles }, polygon);

      scene.primitives.add(collection);

      expect(await scene.pickAsync(Cartesian2.ZERO)).toBeUndefined();
    });

    it("does not pick if empty", async () => {
      collection = new BufferPolygonCollection({
        positionDatatype: ComponentDatatype.INT,
        allowPicking: true,
      });

      scene.primitives.add(collection);

      expect(await scene.pickAsync(Cartesian2.ZERO)).toBeUndefined();
    });

    it("does not pick if collection.show = false", async () => {
      collection = new BufferPolygonCollection({
        positionDatatype: ComponentDatatype.INT,
        allowPicking: true,
      });

      const polygon = new BufferPolygon();
      collection.add({ positions, triangles }, polygon);

      scene.primitives.add(collection);

      expect(await scene.pickAsync(Cartesian2.ZERO)).toEqual(
        jasmine.objectContaining({ collection, index: 0 }),
      );

      collection.show = false;

      expect(await scene.pickAsync(Cartesian2.ZERO)).toBeUndefined();
    });

    it("does not pick if polygon.show = false", async () => {
      collection = new BufferPolygonCollection({
        positionDatatype: ComponentDatatype.INT,
        allowPicking: true,
      });

      const polygon = new BufferPolygon();
      collection.add({ positions, triangles }, polygon);
      collection.add({ positions, triangles }, polygon);

      scene.primitives.add(collection);

      expect(await scene.pickAsync(Cartesian2.ZERO)).toEqual(
        jasmine.objectContaining({ collection, index: 0 }),
      );

      collection.get(0, polygon).show = false;

      expect(await scene.pickAsync(Cartesian2.ZERO)).toEqual(
        jasmine.objectContaining({ collection, index: 1 }),
      );

      collection.get(1, polygon).show = false;

      expect(await scene.pickAsync(Cartesian2.ZERO)).toBeUndefined();
    });
  },
  "WebGPU",
);
