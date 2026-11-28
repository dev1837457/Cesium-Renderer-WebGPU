import {
  Cartesian3,
  Color,
  Matrix4,
  OrthographicFrustum,
  defined,
} from "@cesium/core";
import { EllipsoidPrimitive, Material } from "../../index.js";
import createScene from "../../../../Specs/createScene.js";

describe(
  "Scene/EllipsoidPrimitive",
  function () {
    let scene;
    let ellipsoid;

    beforeAll(function () {
      scene = createScene();
      scene.primitives.destroyPrimitives = false;
      scene.frameState.scene3DOnly = false;
    });

    afterAll(function () {
      scene.destroyForSpecs();
    });

    beforeEach(function () {
      ellipsoid = new EllipsoidPrimitive();
      const offset = new Cartesian3(1.02, 0.0, 0.0);
      scene.camera.lookAtTransform(Matrix4.IDENTITY, offset);
    });

    afterEach(function () {
      scene.primitives.removeAll();
      if (defined(ellipsoid) && !ellipsoid.isDestroyed()) {
        ellipsoid = ellipsoid.destroy();
      }
    });

    it("gets the default properties", function () {
      expect(ellipsoid.show).toEqual(true);
      expect(ellipsoid.center).toEqual(Cartesian3.ZERO);
      expect(ellipsoid.radii).toBeUndefined();
      expect(ellipsoid.modelMatrix).toEqual(Matrix4.IDENTITY);
      expect(ellipsoid.material.type).toEqual(Material.ColorType);
      expect(ellipsoid.debugShowBoundingVolume).toEqual(false);
    });

    it("Constructs with options", function () {
      const material = Material.fromType(Material.StripeType);
      const e = new EllipsoidPrimitive({
        center: new Cartesian3(1.0, 2.0, 3.0),
        radii: new Cartesian3(4.0, 5.0, 6.0),
        modelMatrix: Matrix4.fromUniformScale(2.0),
        show: false,
        material: material,
        id: "id",
        debugShowBoundingVolume: true,
      });

      expect(e.center).toEqual(new Cartesian3(1.0, 2.0, 3.0));
      expect(e.radii).toEqual(new Cartesian3(4.0, 5.0, 6.0));
      expect(e.modelMatrix).toEqual(Matrix4.fromUniformScale(2.0));
      expect(e.show).toEqual(false);
      expect(e.material).toBe(material);
      expect(e.id).toEqual("id");
      expect(e.debugShowBoundingVolume).toEqual(true);

      e.destroy();
    });

    it("renders with the default material", async function () {
      ellipsoid.radii = new Cartesian3(1.0, 1.0, 1.0);

      await expectAsync(Promise.resolve(scene)).toRender([0, 0, 0, 255]);

      scene.primitives.add(ellipsoid);
      await expectAsync(Promise.resolve(scene)).notToRender([0, 0, 0, 255]);
    });

    it("renders with a custom modelMatrix", async function () {
      ellipsoid.radii = new Cartesian3(0.1, 0.1, 0.1);
      ellipsoid.modelMatrix = Matrix4.fromScale(
        new Cartesian3(10.0, 10.0, 10.0),
      );

      await expectAsync(Promise.resolve(scene)).toRender([0, 0, 0, 255]);

      scene.primitives.add(ellipsoid);
      await expectAsync(Promise.resolve(scene)).notToRender([0, 0, 0, 255]);
    });

    it("renders a translucent ellipsoid with weighted translucency", async function () {
      ellipsoid.radii = new Cartesian3(1.0, 1.0, 1.0);
      ellipsoid.material.uniforms.color = Color.RED.withAlpha(0.5);
      scene.primitives.add(ellipsoid);
      await expectAsync(Promise.resolve(scene)).toRenderAndCall((rgba) => {
        expect(rgba[0]).toBeGreaterThan(0);
        expect(rgba[1]).toBeLessThan(rgba[0]);
        expect(rgba[2]).toBeLessThan(rgba[0]);
      });
    });

    it("renders and picks a custom material with an orthographic camera", async function () {
      ellipsoid.radii = new Cartesian3(1.0, 1.0, 1.0);
      scene.primitives.add(ellipsoid);
      const frustum = scene.camera.frustum;
      scene.camera.frustum = new OrthographicFrustum({
        width: 2.0,
        aspectRatio: 1.0,
        near: 0.01,
        far: 4.0,
      });
      try {
        await expectAsync(Promise.resolve(scene)).notToRender([0, 0, 0, 255]);
        ellipsoid.material = new Material({
          translucent: false,
          fabric: { components: { diffuse: "vec3f(0.0, 1.0, 0.0)" } },
        });
        await expectAsync(Promise.resolve(scene)).toRender([0, 255, 0, 255]);
        await expectAsync(Promise.resolve(scene)).toPickPrimitive(ellipsoid);
      } finally {
        scene.camera.frustum = frustum;
      }
    });

    it("renders two with a vertex array cache hit", async function () {
      ellipsoid.radii = new Cartesian3(1.0, 1.0, 1.0);
      const ellipsoid2 = new EllipsoidPrimitive();
      ellipsoid2.radii = new Cartesian3(1.0, 1.0, 1.0);

      await expectAsync(Promise.resolve(scene)).toRender([0, 0, 0, 255]);

      scene.primitives.add(ellipsoid);
      let result;
      await expectAsync(Promise.resolve(scene)).toRenderAndCall(
        function (rgba) {
          result = rgba;
          expect(rgba).not.toEqual([0, 0, 0, 255]);
        },
      );

      await expectAsync(Promise.resolve(scene)).toRender(result);

      scene.primitives.add(ellipsoid2);
      await expectAsync(Promise.resolve(scene)).notToRender([0, 0, 0, 255]);
      await expectAsync(Promise.resolve(scene)).notToRender(result);

      ellipsoid2.destroy();
    });

    it("renders bounding volume with debugShowBoundingVolume", async function () {
      const scene = createScene();
      scene.primitives.add(
        new EllipsoidPrimitive({
          radii: new Cartesian3(1.0, 1.0, 1.0),
          debugShowBoundingVolume: true,
        }),
      );

      const camera = scene.camera;
      camera.position = new Cartesian3(1.02, 0.0, 0.0);
      camera.direction = Cartesian3.negate(Cartesian3.UNIT_X, new Cartesian3());
      camera.up = Cartesian3.clone(Cartesian3.UNIT_Z);

      await expectAsync(Promise.resolve(scene)).notToRender([0, 0, 0, 255]);
      scene.destroyForSpecs();
    });

    it("does not render when show is false", async function () {
      ellipsoid.radii = new Cartesian3(1.0, 1.0, 1.0);
      ellipsoid.show = false;

      await expectAsync(Promise.resolve(scene)).toRender([0, 0, 0, 255]);
    });

    it("does not render without radii", async function () {
      await expectAsync(Promise.resolve(scene)).toRender([0, 0, 0, 255]);
    });

    it("does not render when not in view due to center", async function () {
      ellipsoid.radii = new Cartesian3(1.0, 1.0, 1.0);
      ellipsoid.center = new Cartesian3(10.0, 0.0, 0.0);

      await expectAsync(Promise.resolve(scene)).toRender([0, 0, 0, 255]);

      scene.primitives.add(ellipsoid);
      await expectAsync(Promise.resolve(scene)).toRender([0, 0, 0, 255]);
    });

    it("is picked", async function () {
      ellipsoid.radii = new Cartesian3(1.0, 1.0, 1.0);
      ellipsoid.id = "id";

      scene.primitives.add(ellipsoid);

      await expectAsync(Promise.resolve(scene)).toPickAndCall(
        function (result) {
          expect(result.primitive).toEqual(ellipsoid);
          expect(result.id).toEqual("id");
        },
      );
    });

    it("is not picked (show === false)", async function () {
      ellipsoid.radii = new Cartesian3(1.0, 1.0, 1.0);
      ellipsoid.show = false;

      scene.primitives.add(ellipsoid);

      await expectAsync(Promise.resolve(scene)).notToPick();
    });

    it("is not picked (alpha === 0.0)", async function () {
      ellipsoid.radii = new Cartesian3(1.0, 1.0, 1.0);
      ellipsoid.material.uniforms.color.alpha = 0.0;

      scene.primitives.add(ellipsoid);

      await expectAsync(Promise.resolve(scene)).notToPick();
    });

    it("isDestroyed", function () {
      expect(ellipsoid.isDestroyed()).toEqual(false);
      ellipsoid.destroy();
      expect(ellipsoid.isDestroyed()).toEqual(true);
    });

    it("throws when rendered without a material", function () {
      ellipsoid.radii = new Cartesian3(1.0, 1.0, 1.0);
      ellipsoid.material = undefined;

      scene.primitives.add(ellipsoid);

      expect(function () {
        scene.renderForSpecs();
      }).toThrowDeveloperError();
    });
  },
  "WebGL",
);
