import { Cartesian2, Cartesian3, Color, Matrix4 } from "@cesium/core";
import {
  BlendOption,
  BufferPoint,
  BufferPointCollection,
  BufferPointMaterial,
  Camera,
  SceneMode,
} from "../../index.js";
import { createWebGPUScene } from "../../../../Specs/createScene.js";
import {
  expectWebGPUPixels,
  readWebGPUScenePixels,
} from "../../../../Specs/webgpu.js";

describe(
  "Scene/renderBufferPointCollection",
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

    it("renders points", async function () {
      collection = new BufferPointCollection({
        blendOption: BlendOption.OPAQUE,
      });

      const point = new BufferPoint();
      collection.add({ position: new Cartesian3(0, -1000, 0) }, point);

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(collection);
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 255, 255, 255],
      );
    });

    it("renders points after blendOption changes", async function () {
      collection = new BufferPointCollection({
        blendOption: BlendOption.OPAQUE,
      });

      const point = new BufferPoint();
      const material = new BufferPointMaterial({
        color: Color.RED.withAlpha(0.5),
        size: 8,
      });
      collection.add(
        { position: new Cartesian3(0, -1000, 0), material },
        point,
      );
      scene.primitives.add(collection);

      // Blending is disabled in the opaque pass, so alpha has no effect.
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [255, 0, 0, 255]);

      collection.blendOption = BlendOption.TRANSLUCENT;
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [128, 0, 0, 255]);

      collection.blendOption = BlendOption.OPAQUE;
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [255, 0, 0, 255]);
    });

    it("renders points with color", async function () {
      collection = new BufferPointCollection({
        blendOption: BlendOption.TRANSLUCENT,
      });

      const point = new BufferPoint();
      const material = new BufferPointMaterial({ color: Color.RED, size: 8 });

      collection.add(
        { position: new Cartesian3(0, -1000, 0), material },
        point,
      );

      scene.primitives.add(collection);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [255, 0, 0, 255]);

      Color.clone(Color.GREEN, material.color);
      point.setMaterial(material);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 128, 0, 255]);

      material.color.alpha = 0.5;
      point.setMaterial(material);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 64, 0, 255]);
    });

    it("renders points with updated positions", async function () {
      scene.camera.setView({
        destination: new Cartesian3(0, 0, 10000),
        orientation: {
          direction: new Cartesian3(0, 0, -1),
          up: Cartesian3.UNIT_Y,
        },
      });

      collection = new BufferPointCollection({
        blendOption: BlendOption.OPAQUE,
      });

      const point = new BufferPoint();
      const material = new BufferPointMaterial({ size: 8 });
      const position = Cartesian3.ZERO;

      Color.fromBytes(255, 0, 0, 255, material.color);
      collection.add({ position, material }, point);

      // Use extra primitive to keep bounding volume in view, and require
      // that geometry (not just bounding volume) is updated.
      Color.fromBytes(0, 0, 255, 255, material.color);
      collection.add({ position, material }, point);

      scene.primitives.add(collection);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [255, 0, 0, 255]);

      collection.get(0, point);
      point.setPosition(new Cartesian3(0, 0, 20000));
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 255, 255]);
    });

    it("renders points after GPU resources are destroyed", async function () {
      collection = new BufferPointCollection({
        blendOption: BlendOption.OPAQUE,
      });

      const point = new BufferPoint();
      const material = new BufferPointMaterial({ color: Color.RED, size: 8 });
      collection.add(
        { position: new Cartesian3(0, -1000, 0), material },
        point,
      );

      scene.primitives.add(collection);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [255, 0, 0, 255]);

      collection.destroy();
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [255, 0, 0, 255]);
    });

    it("renders points with sort order", async function () {
      collection = new BufferPointCollection({
        blendOption: BlendOption.OPAQUE,
      });

      const point = new BufferPoint();

      collection.add({ position: new Cartesian3(0, -1000, 0) }, point);
      point.setMaterial(new BufferPointMaterial({ color: Color.RED, size: 8 }));

      collection.add({ position: new Cartesian3(0, -1000, 0) }, point);
      point.setMaterial(
        new BufferPointMaterial({ color: Color.BLUE, size: 8 }),
      );

      scene.primitives.add(collection);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [255, 0, 0, 255]);

      collection.sort((a, b) => b.featureId - a.featureId);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 255, 255]);
    });

    it("renders points with updated modelMatrix", async function () {
      collection = new BufferPointCollection({
        blendOption: BlendOption.OPAQUE,
      });

      const point = new BufferPoint();
      collection.add({ position: new Cartesian3(0, -1000, 0) }, point);

      scene.primitives.add(collection);
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 255, 255, 255],
      );

      Matrix4.fromUniformScale(0.0, collection.modelMatrix);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("draws a nearer translucent point over a farther one without OIT", async function () {
      const sceneWithoutOIT = await createWebGPUScene({
        contextOptions: { device: scene.context.device },
        orderIndependentTranslucency: false,
      });
      sceneWithoutOIT.camera.position = new Cartesian3(10.0, 0.0, 0.0);
      sceneWithoutOIT.camera.direction = new Cartesian3(-1.0, 0.0, 0.0);
      sceneWithoutOIT.camera.up = Cartesian3.clone(Cartesian3.UNIT_Z);

      collection = new BufferPointCollection();
      const point = new BufferPoint();
      const near = new BufferPointMaterial({ color: Color.RED, size: 16 });
      const far = new BufferPointMaterial({ color: Color.LIME, size: 16 });
      collection.add(
        { position: new Cartesian3(5, 0, 0), material: near },
        point,
      );
      collection.add(
        { position: new Cartesian3(-5, 0, 0), material: far },
        point,
      );
      sceneWithoutOIT.primitives.add(collection);

      expectWebGPUPixels(
        await readWebGPUScenePixels(sceneWithoutOIT),
        [255, 0, 0, 255],
      );

      sceneWithoutOIT.primitives.removeAll();
      sceneWithoutOIT.destroyForSpecs();
    });

    it("does not render if empty", async function () {
      collection = new BufferPointCollection({
        blendOption: BlendOption.OPAQUE,
      });

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(collection);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("does not render if collection.show = false", async function () {
      collection = new BufferPointCollection({
        blendOption: BlendOption.OPAQUE,
      });

      const point = new BufferPoint();
      collection.add({ position: new Cartesian3(0, -1000, 0) }, point);

      scene.primitives.add(collection);
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 255, 255, 255],
      );

      collection.show = false;
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("does not render if point.show = false", async function () {
      collection = new BufferPointCollection({
        blendOption: BlendOption.OPAQUE,
      });

      const point = new BufferPoint();
      collection.add({ position: new Cartesian3(0, -1000, 0) }, point);

      scene.primitives.add(collection);
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 255, 255, 255],
      );

      point.show = false;
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("picks points", async () => {
      collection = new BufferPointCollection({ allowPicking: true });

      const point = new BufferPoint();
      const position = new Cartesian3(0, -1000, 0);
      collection.add({ position }, point);
      collection.add({ position }, point);

      scene.primitives.add(collection);

      // Points drawn and picked in collection order.
      expect(await scene.pickAsync(Cartesian2.ZERO)).toEqual(
        jasmine.objectContaining({ collection, index: 0 }),
      );
    });

    it("drill picks points", async () => {
      collection = new BufferPointCollection({ allowPicking: true });

      const point = new BufferPoint();
      const position = new Cartesian3(0, -1000, 0);
      const positionBad = new Cartesian3(-10e8, 0, 0);
      collection.add({ position }, point);
      collection.add({ position: positionBad }, point);
      collection.add({ position }, point);

      scene.primitives.add(collection);

      // Points drawn and picked in collection order.
      const results = await scene.drillPick(Cartesian2.ZERO);
      expect(results.map((result) => result.index)).toEqual([0, 2]);
    });

    it("does not pick if picking disabled", async () => {
      collection = new BufferPointCollection({ allowPicking: false });

      const point = new BufferPoint();
      const position = new Cartesian3(0, -1000, 0);
      collection.add({ position }, point);

      scene.primitives.add(collection);

      expect(await scene.pickAsync(Cartesian2.ZERO)).toBeUndefined();
    });

    it("does not pick if empty", async () => {
      collection = new BufferPointCollection({ allowPicking: true });

      scene.primitives.add(collection);

      expect(await scene.pickAsync(Cartesian2.ZERO)).toBeUndefined();
    });

    it("does not pick if collection.show = false", async () => {
      collection = new BufferPointCollection({ allowPicking: true });

      const point = new BufferPoint();
      const position = new Cartesian3(0, -1000, 0);
      collection.add({ position }, point);

      scene.primitives.add(collection);

      expect(await scene.pickAsync(Cartesian2.ZERO)).toEqual(
        jasmine.objectContaining({ collection, index: 0 }),
      );

      collection.show = false;

      expect(await scene.pickAsync(Cartesian2.ZERO)).toBeUndefined();
    });

    it("does not pick if point.show = false", async () => {
      collection = new BufferPointCollection({ allowPicking: true });

      const point = new BufferPoint();
      const position = new Cartesian3(0, -1000, 0);
      collection.add({ position }, point);
      collection.add({ position }, point);

      scene.primitives.add(collection);

      expect(await scene.pickAsync(Cartesian2.ZERO)).toEqual(
        jasmine.objectContaining({ collection, index: 0 }),
      );

      collection.get(0, point).show = false;

      expect(await scene.pickAsync(Cartesian2.ZERO)).toEqual(
        jasmine.objectContaining({ collection, index: 1 }),
      );

      collection.get(1, point).show = false;

      expect(await scene.pickAsync(Cartesian2.ZERO)).toBeUndefined();
    });
  },
  "WebGPU",
);
