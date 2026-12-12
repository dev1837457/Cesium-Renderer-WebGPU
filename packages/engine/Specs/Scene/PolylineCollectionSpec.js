import {
  BoundingSphere,
  Cartesian2,
  Cartesian3,
  Cartesian4,
  Color,
  DistanceDisplayCondition,
  EncodedCartesian3,
  HeadingPitchRange,
  Math as CesiumMath,
  Matrix3,
  Matrix4,
} from "@cesium/core";
import {
  Camera,
  Material,
  PolylineCollection,
  SceneMode,
} from "../../index.js";
import { createWebGPUScene } from "../../../../Specs/createScene.js";
import {
  expectWebGPUPixels,
  readWebGPUScenePixels,
} from "../../../../Specs/webgpu.js";

describe(
  "Scene/PolylineCollection",
  function () {
    let scene;
    let polylines;

    beforeAll(async function () {
      scene = await createWebGPUScene();
      scene.primitives.destroyPrimitives = false;
    });

    afterAll(function () {
      scene?.destroyForSpecs();
    });

    beforeEach(function () {
      polylines = new PolylineCollection();
      scene.mode = SceneMode.SCENE3D;
      scene.camera = new Camera(scene);
    });

    afterEach(function () {
      scene?.primitives.removeAll();
      if (!polylines.isDestroyed()) {
        polylines.removeAll();
        polylines.destroy();
      }
    });

    it("default constructs a polyline", function () {
      const p = polylines.add();
      expect(p.show).toEqual(true);
      expect(p.positions.length).toEqual(0);
      expect(p.width).toEqual(1.0);
      expect(p.material.uniforms.color).toEqual(new Color(1.0, 1.0, 1.0, 1.0));
      expect(p.id).not.toBeDefined();
      expect(p.loop).toEqual(false);
    });

    it("explicitly constructs a polyline", function () {
      const material = Material.fromType(Material.PolylineOutlineType);
      const p = polylines.add({
        show: false,
        positions: [
          new Cartesian3(1.0, 2.0, 3.0),
          new Cartesian3(4.0, 5.0, 6.0),
          new Cartesian3(7.0, 8.0, 9.0),
        ],
        loop: true,
        width: 2,
        material: material,
        id: "id",
      });

      expect(p.show).toEqual(false);
      expect(p.positions[0]).toEqual(new Cartesian3(1.0, 2.0, 3.0));
      expect(p.positions[1]).toEqual(new Cartesian3(4.0, 5.0, 6.0));
      expect(p.positions[2]).toEqual(new Cartesian3(7.0, 8.0, 9.0));
      expect(p.positions.length).toEqual(3);
      expect(p.loop).toEqual(true);
      expect(p.width).toEqual(2);
      expect(p.material.uniforms.color).toEqual(material.uniforms.color);
      expect(p.material.uniforms.outlineColor).toEqual(
        material.uniforms.outlineColor,
      );
      expect(p.material.uniforms.outlineWidth).toEqual(
        material.uniforms.outlineWidth,
      );
      expect(p.id).toEqual("id");
    });

    it("sets polyline properties", function () {
      const material = Material.fromType(Material.PolylineOutlineType);
      const p = polylines.add();
      p.show = false;
      p.positions = [
        new Cartesian3(1.0, 2.0, 3.0),
        new Cartesian3(4.0, 5.0, 6.0),
        new Cartesian3(7.0, 8.0, 9.0),
      ];
      p.loop = true;
      p.width = 2;
      p.material = material;

      expect(p.show).toEqual(false);
      expect(p.positions[0]).toEqual(new Cartesian3(1.0, 2.0, 3.0));
      expect(p.positions[1]).toEqual(new Cartesian3(4.0, 5.0, 6.0));
      expect(p.positions[2]).toEqual(new Cartesian3(7.0, 8.0, 9.0));
      expect(p.positions.length).toEqual(3);
      expect(p.loop).toEqual(true);
      expect(p.width).toEqual(2);
      expect(p.material.uniforms.color).toEqual(material.uniforms.color);
      expect(p.material.uniforms.outlineColor).toEqual(
        material.uniforms.outlineColor,
      );
      expect(p.material.uniforms.outlineWidth).toEqual(
        material.uniforms.outlineWidth,
      );
    });

    it("constructor sets loop only when number of positions is greater than 2", function () {
      const p = polylines.add({
        positions: [
          new Cartesian3(0.0, 1.0, 2.0),
          new Cartesian3(3.0, 4.0, 5.0),
        ],
        loop: true,
      });

      expect(p.positions.length).toEqual(2);
    });

    it("sets loop only when number of positions is greater than 2", function () {
      const p = polylines.add({
        positions: [
          new Cartesian3(0.0, 1.0, 2.0),
          new Cartesian3(3.0, 4.0, 5.0),
        ],
      });
      p.loop = true;

      expect(p.positions.length).toEqual(2);
    });

    it("sets removed polyline properties", function () {
      const p = polylines.add();
      polylines.remove(p);
      p.show = false;
      expect(p.show).toEqual(false);
    });

    it("has zero polylines when constructed", function () {
      expect(polylines.length).toEqual(0);
    });

    it("adds a polyline", function () {
      const p = polylines.add({
        positions: [
          {
            x: 1.0,
            y: 2.0,
            z: 3.0,
          },
          {
            x: 2.0,
            y: 3.0,
            z: 4.0,
          },
        ],
      });

      expect(polylines.length).toEqual(1);
      expect(polylines.get(0) === p).toEqual(true);
    });

    it("removes the first polyline", function () {
      const one = polylines.add({
        positions: [
          {
            x: 1.0,
            y: 2.0,
            z: 3.0,
          },
          {
            x: 2.0,
            y: 3.0,
            z: 4.0,
          },
        ],
      });
      const two = polylines.add({
        positions: [
          {
            x: 4.0,
            y: 5.0,
            z: 6.0,
          },
          {
            x: 2.0,
            y: 3.0,
            z: 4.0,
          },
        ],
      });

      expect(polylines.length).toEqual(2);

      expect(polylines.remove(one)).toEqual(true);

      expect(polylines.length).toEqual(1);
      expect(polylines.get(0) === two).toEqual(true);
    });

    it("removes the last polyline", function () {
      const one = polylines.add({
        positions: [
          {
            x: 1.0,
            y: 2.0,
            z: 3.0,
          },
          {
            x: 2.0,
            y: 3.0,
            z: 4.0,
          },
        ],
      });
      const two = polylines.add({
        positions: [
          {
            x: 4.0,
            y: 5.0,
            z: 6.0,
          },
          {
            x: 2.0,
            y: 3.0,
            z: 4.0,
          },
        ],
      });

      expect(polylines.length).toEqual(2);

      expect(polylines.remove(two)).toEqual(true);

      expect(polylines.length).toEqual(1);
      expect(polylines.get(0) === one).toEqual(true);
    });

    it("removes the same polyline twice", function () {
      const p = polylines.add({
        positions: [
          {
            x: 1.0,
            y: 2.0,
            z: 3.0,
          },
          {
            x: 2.0,
            y: 3.0,
            z: 4.0,
          },
        ],
      });
      expect(polylines.length).toEqual(1);

      expect(polylines.remove(p)).toEqual(true);
      expect(polylines.length).toEqual(0);

      expect(polylines.remove(p)).toEqual(false);
      expect(polylines.length).toEqual(0);
    });

    it("returns false when removing undefined", function () {
      polylines.add({
        positions: [
          {
            x: 1.0,
            y: 2.0,
            z: 3.0,
          },
          {
            x: 2.0,
            y: 3.0,
            z: 4.0,
          },
        ],
      });
      expect(polylines.length).toEqual(1);

      expect(polylines.remove(undefined)).toEqual(false);
      expect(polylines.length).toEqual(1);
    });

    it("adds and removes polylines", function () {
      const one = polylines.add({
        positions: [
          {
            x: 1.0,
            y: 2.0,
            z: 3.0,
          },
          {
            x: 2.0,
            y: 3.0,
            z: 4.0,
          },
        ],
      });
      const two = polylines.add({
        positions: [
          {
            x: 4.0,
            y: 5.0,
            z: 6.0,
          },
          {
            x: 2.0,
            y: 3.0,
            z: 4.0,
          },
        ],
      });
      expect(polylines.length).toEqual(2);
      expect(polylines.get(0) === one).toEqual(true);
      expect(polylines.get(1) === two).toEqual(true);

      expect(polylines.remove(two)).toEqual(true);
      const three = polylines.add({
        positions: [
          {
            x: 7.0,
            y: 8.0,
            z: 9.0,
          },
          {
            x: 2.0,
            y: 3.0,
            z: 4.0,
          },
        ],
      });
      expect(polylines.length).toEqual(2);
      expect(polylines.get(0) === one).toEqual(true);
      expect(polylines.get(1) === three).toEqual(true);
    });

    it("removes all polylines", function () {
      polylines.add({
        positions: [
          {
            x: 1.0,
            y: 2.0,
            z: 3.0,
          },
          {
            x: 2.0,
            y: 3.0,
            z: 4.0,
          },
        ],
      });
      polylines.add({
        positions: [
          {
            x: 4.0,
            y: 5.0,
            z: 6.0,
          },
          {
            x: 2.0,
            y: 3.0,
            z: 4.0,
          },
        ],
      });
      expect(polylines.length).toEqual(2);

      polylines.removeAll();
      expect(polylines.length).toEqual(0);
    });

    it("removal of polyline from polyLinesToUpdate is deferred until scene is updated", function () {
      const firstPolyline = polylines.add();
      const secondPolyline = polylines.add();

      firstPolyline.width = 4;
      secondPolyline.width = 5;

      expect(polylines._polylinesToUpdate.length).toEqual(2);
      polylines.remove(secondPolyline);
      polylines.update(scene.frameState);

      expect(polylines._polylinesToUpdate.length).toEqual(1);
    });

    it("removal of polyline from polylinesToUpdate after polyline is made dirty multiple times", function () {
      const firstPolyline = polylines.add();
      const secondPolyline = polylines.add();

      firstPolyline.width = 4;
      secondPolyline.width = 5;
      secondPolyline.width = 7; // Making the polyline dirty twice shouldn't affect the length of `_polylinesToUpdate`

      expect(polylines._polylinesToUpdate.length).toEqual(2);

      polylines.remove(secondPolyline);
      polylines.update(scene.frameState);

      expect(polylines._polylinesToUpdate.length).toEqual(1);
    });

    it("can check if it contains a polyline", function () {
      const polyline = polylines.add();

      expect(polylines.contains(polyline)).toEqual(true);
    });

    it("returns false when checking if it contains a polyline it does not contain", function () {
      const polyline = polylines.add();
      polylines.remove(polyline);

      expect(polylines.contains(polyline)).toEqual(false);
    });

    it("does not contain undefined", function () {
      expect(polylines.contains(undefined)).toEqual(false);
    });

    it("does not contain random other objects", function () {
      expect(polylines.contains({})).toEqual(false);
      expect(polylines.contains(new Cartesian3())).toEqual(false);
    });

    it("does not render when constructed", async function () {
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("renders and picks polylines with custom Fabric uniforms", async function () {
      const fabric = {
        type: "PolylineFabricSpec",
        uniforms: { tint: Color.RED.clone() },
        components: { diffuse: "tint.rgb", alpha: "tint.a" },
      };
      const positions = [
        new Cartesian3(0.0, -1000000.0, 0.0),
        new Cartesian3(0.0, 1000000.0, 0.0),
      ];
      polylines.add({
        show: false,
        positions,
        material: new Material({ fabric }),
      });
      const material = new Material({ fabric });
      material.uniforms.tint = Color.LIME.clone();
      const line = polylines.add({ positions, width: 4, material });
      scene.primitives.add(polylines);

      const { canvas } = scene;
      const { width, height } = canvas;
      canvas.width = canvas.height = 65;
      try {
        const center = new Cartesian2(32, 32);
        const pixel = { x: center.x, y: center.y, width: 1, height: 1 };
        scene.camera.viewBoundingSphere(BoundingSphere.fromPoints(positions));
        expectWebGPUPixels(
          await readWebGPUScenePixels(scene, pixel),
          [0, 255, 0, 255],
        );
        expect((await scene.pickAsync(center))?.primitive).toBe(line);

        material.uniforms.tint = Color.TRANSPARENT.clone();
        expectWebGPUPixels(
          await readWebGPUScenePixels(scene, pixel),
          [0, 0, 0, 255],
        );
        expect(await scene.pickAsync(center)).toBeUndefined();
      } finally {
        canvas.width = width;
        canvas.height = height;
      }
    });

    it("renders polylines. one polyline with no positions", async function () {
      const positions = [];
      for (let i = 0; i < 100; ++i) {
        positions.push({
          x: 0,
          y: -1000000,
          z: 0,
        });
        positions.push({
          x: 0,
          y: 1000000,
          z: 0,
        });
      }

      polylines.add({
        positions: positions,
      });
      polylines.add();
      polylines.add({
        positions: positions,
      });

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    });

    it("does not crash if polyline has one position", async function () {
      polylines.add({
        positions: [
          {
            x: 1647745.6656519484,
            y: 4949018.87918947,
            z: 3661524.164064342,
          },
        ],
      });

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("renders polylines with duplicate positions at construction", async function () {
      polylines.add({
        positions: [
          new Cartesian3(0.0, -1000000.0, 0.0),
          new Cartesian3(0.0, 1000000.0, 0.0),
          new Cartesian3(0.0, 1000000.0, 0.0),
          new Cartesian3(0.0, 2000000.0, 0.0),
        ],
      });

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    });

    it("renders polylines with duplicate positions after setting positions", async function () {
      const p = polylines.add();
      p.positions = [
        new Cartesian3(0.0, -1000000.0, 0.0),
        new Cartesian3(0.0, 1000000.0, 0.0),
        new Cartesian3(0.0, 1000000.0, 0.0),
        new Cartesian3(0.0, 2000000.0, 0.0),
      ];

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    });

    it("does not render polyline if show is false", async function () {
      const p = polylines.add();
      p.positions = [
        new Cartesian3(0.0, -1000000.0, 0.0),
        new Cartesian3(0.0, 1000000.0, 0.0),
        new Cartesian3(0.0, 2000000.0, 0.0),
      ];

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      polylines.show = false;
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("A polyline that used to cross the IDL but now does not, triggers vertex creation (This code used to crash)", function () {
      //Need to be in 2D or CV
      scene.mode = SceneMode.SCENE2D;

      //These positions cross the IDL
      const positions = [];
      positions.push({
        x: 12163600,
        y: -47362500,
        z: 40812700,
      });
      positions.push({
        x: -50442500,
        y: 83936900,
        z: 37992500,
      });

      //Create a line
      const line = polylines.add({
        positions: positions,
      });

      //Render it
      scene.primitives.add(polylines);
      scene.render();

      //We need to set positions and render it again
      //in order for BufferUsage.STREAM_DRAW to be
      //triggered, which ends up rebuilding vertex arrays.
      line.positions = positions;
      scene.render();

      //Now set the second position which results in a line that does not cross the IDL
      positions[1] = {
        x: 19616100,
        y: -46499100,
        z: 38870500,
      };
      line.positions = positions;

      //Render the new line.  The fact that the new position no longer crosses the IDL
      //is what triggers the vertex array creation.  If the vertex array were not
      //recreaated, an exception would be thrown do to positions having less data then expected.
      scene.render();
    });

    it("renders 64K vertices of same polyline", async function () {
      const positions = [];
      for (let i = 0; i < CesiumMath.SIXTY_FOUR_KILOBYTES / 2; ++i) {
        positions.push({
          x: 0,
          y: -1000000,
          z: 0,
        });
        positions.push({
          x: 0,
          y: 1000000,
          z: 0,
        });
      }

      polylines.add({
        positions: positions,
      });
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    });

    it("creates two vertex arrays and renders", async function () {
      const positions = [];
      for (let i = 0; i < CesiumMath.SIXTY_FOUR_KILOBYTES / 2; ++i) {
        positions.push({
          x: 0,
          y: -1000000,
          z: 0,
        });
        positions.push({
          x: 0,
          y: 1000000,
          z: 0,
        });
      }

      const p1 = polylines.add({
        positions: positions,
      });
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      p1.show = false;
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      polylines.add({
        positions: positions,
      });

      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    });

    it("renders more than 64K vertices of same polyline", async function () {
      const positions = [];
      for (let i = 0; i < CesiumMath.SIXTY_FOUR_KILOBYTES; ++i) {
        positions.push({
          x: 0,
          y: -1000000,
          z: 0,
        });
        positions.push({
          x: 0,
          y: 1000000,
          z: 0,
        });
      }
      positions.push({
        x: 0,
        y: -1000000,
        z: 0,
      });
      positions.push({
        x: 0,
        y: 1000000,
        z: 0,
      });

      polylines.add({
        positions: positions,
      });
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    });

    it("renders a polyline with no positions", async function () {
      const positions = [];
      for (let i = 0; i < 100; ++i) {
        positions.push({
          x: 0,
          y: -1000000,
          z: 0,
        });
        positions.push({
          x: 0,
          y: 1000000,
          z: 0,
        });
      }

      polylines.add({
        positions: positions,
      });
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      polylines.add({
        positions: [],
      });

      scene?.primitives.removeAll();
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    });

    it("renders an updated polyline with no positions using set positions", async function () {
      const positions = [];
      for (let i = 0; i < 100; ++i) {
        positions.push({
          x: 0,
          y: -1000000,
          z: 0,
        });
        positions.push({
          x: 0,
          y: 1000000,
          z: 0,
        });
      }

      polylines.add({
        positions: positions,
      });
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      const p2 = polylines.add({
        positions: [],
      });

      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      //recreates vertex array because buffer usage changed
      p2.positions = [];
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      //should call PolylineCollection.writePositionsUpdate
      p2.positions = [];
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    });

    it("renders an updated polyline with no positions using show", async function () {
      const positions = [];
      for (let i = 0; i < 100; ++i) {
        positions.push({
          x: 0,
          y: -1000000,
          z: 0,
        });
        positions.push({
          x: 0,
          y: 1000000,
          z: 0,
        });
      }

      polylines.add({
        positions: positions,
      });
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      const p2 = polylines.add({
        positions: [],
      });
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      //recreates vertex array because buffer usage changed
      p2.show = false;
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      //should call PolylineCollection.writeMiscUpdate
      p2.show = true;
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    });

    it("renders an updated polyline with no positions using material", async function () {
      const positions = [];
      for (let i = 0; i < 100; ++i) {
        positions.push({
          x: 0,
          y: -1000000,
          z: 0,
        });
        positions.push({
          x: 0,
          y: 1000000,
          z: 0,
        });
      }

      polylines.add({
        positions: positions,
      });
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      const p2 = polylines.add({
        positions: [],
      });

      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      //recreates vertex array because buffer usage changed
      p2.material = Material.fromType(Material.PolylineOutlineType);

      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    });

    it("changes buffer usage after 100 iterations of not changing", async function () {
      const positions = [];
      for (let i = 0; i < 100; ++i) {
        positions.push({
          x: 0,
          y: -1000000,
          z: 0,
        });
        positions.push({
          x: 0,
          y: 1000000,
          z: 0,
        });
      }

      const p = polylines.add({
        positions: positions,
      });
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      // changes buffer usage, recreates vertex arrays
      p.positions = positions;
      for (let j = 0; j < 101; ++j) {
        scene.render();
      }
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    });

    it("renders more than 64K vertices of different polylines", async function () {
      const positions = [];
      for (let i = 0; i < CesiumMath.SIXTY_FOUR_KILOBYTES; ++i) {
        positions.push({
          x: -1000000,
          y: -1000000,
          z: 0,
        });
        positions.push({
          x: -1000000,
          y: 1000000,
          z: 0,
        });
      }

      polylines.add({
        positions: positions,
      });
      polylines.add({
        positions: [
          {
            x: 0,
            y: -1000000,
            z: 0,
          },
          {
            x: 0,
            y: 1000000,
            z: 0,
          },
        ],
      });

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    });

    it("renders bounding volume with debugShowBoundingVolume", async function () {
      polylines.debugShowBoundingVolume = true;
      const material = Material.fromType("Color");
      material.uniforms.color = new Color(1.0, 1.0, 1.0, 0.0);
      const p = polylines.add({
        positions: [
          {
            x: 1.0,
            y: -1000.0,
            z: 1.0,
          },
          {
            x: 1.0,
            y: 1000.0,
            z: 1.0,
          },
        ],
        material: material,
      });
      const bounds = BoundingSphere.fromPoints(p.positions);
      scene.camera.viewBoundingSphere(bounds);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    });

    it("does not render", async function () {
      const p = polylines.add({
        positions: [
          {
            x: 0.0,
            y: -1000000.0,
            z: 0.0,
          },
          {
            x: 0.0,
            y: 1000000.0,
            z: 0.0,
          },
        ],
      });

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
      p.show = false;

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("modifies and removes a polyline, then renders", async function () {
      const p = polylines.add({
        positions: [
          {
            x: 0.0,
            y: -1000000.0,
            z: 0.0,
          },
          {
            x: 0.0,
            y: 1000000.0,
            z: 0.0,
          },
        ],
      });

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      polylines.remove(p);

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("renders a green polyline", async function () {
      polylines.add({
        positions: [
          {
            x: 0.0,
            y: -1000000.0,
            z: 0.0,
          },
          {
            x: 0.0,
            y: 1000000.0,
            z: 0.0,
          },
        ],
      });

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    });

    it("adds and renders a polyline", async function () {
      polylines.add({
        positions: [
          {
            x: 0.0,
            y: -1000000.0,
            z: 0.0,
          },
          {
            x: 0.0,
            y: 1000000.0,
            z: 0.0,
          },
        ],
      });

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      polylines.add({
        positions: [
          {
            x: 500000.0,
            y: -1000000.0,
            z: 0.0,
          },
          {
            x: 500000.0,
            y: 1000000.0,
            z: 0.0,
          },
        ],
      });

      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    });

    it("removes and renders a polyline", async function () {
      polylines.add({
        positions: [
          {
            x: 0.0,
            y: -1000000.0,
            z: 0.0,
          },
          {
            x: 0.0,
            y: 1000000.0,
            z: 0.0,
          },
        ],
      });
      const bluePolyline = polylines.add({
        positions: [
          {
            x: 500000.0,
            y: -1000000.0,
            z: 0.0,
          },
          {
            x: 500000.0,
            y: 1000000.0,
            z: 0.0,
          },
        ],
      });

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      polylines.remove(bluePolyline);

      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    });

    it("removes all polylines and renders", async function () {
      polylines.add({
        positions: [
          {
            x: 0.0,
            y: -1000000.0,
            z: 0.0,
          },
          {
            x: 0.0,
            y: 1000000.0,
            z: 0.0,
          },
        ],
      });

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      polylines.removeAll();

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("removes all polylines, adds a polyline, and renders", async function () {
      polylines.add({
        positions: [
          {
            x: 0.0,
            y: -1000000.0,
            z: 0.0,
          },
          {
            x: 0.0,
            y: 1000000.0,
            z: 0.0,
          },
        ],
      });

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      polylines.removeAll();

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      polylines.add({
        positions: [
          {
            x: 0.0,
            y: -1000000.0,
            z: 0.0,
          },
          {
            x: 0.0,
            y: 1000000.0,
            z: 0.0,
          },
        ],
      });

      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    });

    it("renders using polyline positions property", async function () {
      const p = polylines.add({
        positions: [
          {
            x: 0.0,
            y: -1000000.0,
            z: 0.0,
          },
          {
            x: 0.0,
            y: 1000000.0,
            z: 0.0,
          },
        ],
      });

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      p.positions = [
        {
          x: 0.0,
          y: -1000000.0,
          z: -2000000.0,
        },
        {
          x: 0.0,
          y: 1000000.0,
          z: -2000000.0,
        },
      ]; // Behind viewer
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      p.positions = [
        {
          x: 0.0,
          y: -1000000.0,
          z: 0.0,
        },
        {
          x: 0.0,
          y: 1000000.0,
          z: 0.0,
        },
      ]; // Back in front of viewer
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    });

    it("renders and updates one polyline from many polylines using show property", async function () {
      const positions = [
        {
          x: 0.0,
          y: -1000000.0,
          z: -2000000.0,
        },
        {
          x: 0.0,
          y: 1000000.0,
          z: -2000000.0,
        },
      ];
      polylines.add({
        positions: positions,
        width: 2,
      });

      polylines.add({
        positions: positions,
        width: 2,
      });

      polylines.add({
        positions: positions,
        width: 2,
      });

      const p = polylines.add({
        positions: [
          {
            x: 0.0,
            y: -1000000.0,
            z: 0.0,
          },
          {
            x: 0.0,
            y: 1000000.0,
            z: 0.0,
          },
        ],
        width: 2,
      });

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      p.show = false;
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      p.show = true;
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    });

    it("renders using polyline show property", async function () {
      const p = polylines.add({
        positions: [
          {
            x: 0.0,
            y: -1000000.0,
            z: 0.0,
          },
          {
            x: 0.0,
            y: 1000000.0,
            z: 0.0,
          },
        ],
        show: true,
      });

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      p.show = false;
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      p.show = true;
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    });

    it("renders four polylines with different widths", async function () {
      const positions = [];
      for (let i = 0; i < 200; ++i) {
        positions.push(
          {
            x: -1000000.0,
            y: 1000000.0,
            z: 0.0,
          },
          {
            x: -1000000.0,
            y: -1000000.0,
            z: 0.0,
          },
        );
      }
      polylines.add({
        positions: positions,
        width: 3,
      });
      polylines.add({
        positions: positions,
        width: 1,
      });
      polylines.add({
        positions: positions,
        width: 2,
      });
      polylines.add({
        positions: [
          {
            x: 0.0,
            y: -1.0,
            z: 0.0,
          },
          {
            x: 0.0,
            y: 1.0,
            z: 0.0,
          },
        ],
        width: 7,
      });
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    });

    it("renders three polylines with different widths and updates one", async function () {
      const positions = [];
      for (let i = 0; i < 200; ++i) {
        positions.push(
          {
            x: -1000000.0,
            y: 1000000.0,
            z: 0.0,
          },
          {
            x: -1000000.0,
            y: -1000000.0,
            z: 0.0,
          },
        );
      }
      polylines.add({
        positions: positions,
        width: 3,
      });
      polylines.add({
        positions: positions,
        width: 4,
      });
      const p2 = polylines.add({
        positions: [
          {
            x: 0.0,
            y: -1000000.0,
            z: 0.0,
          },
          {
            x: 0.0,
            y: 1000000.0,
            z: 0.0,
          },
        ],
        width: 7,
      });
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      p2.material = Material.fromType(Material.PolylineOutlineType);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      p2.material = Material.fromType(Material.ColorType);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    });

    it("does not render with width 0.0", async function () {
      const line = polylines.add({
        positions: [
          {
            x: 0.0,
            y: -1000000.0,
            z: 0.0,
          },
          {
            x: 0.0,
            y: 1000000.0,
            z: 0.0,
          },
        ],
        width: 7,
      });

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      line.width = 0.0;
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("renders with a distance display condition", async function () {
      const near = 100.0;
      const far = 10000.0;

      const line = polylines.add({
        positions: [
          {
            x: 10.0,
            y: -10.0,
            z: 0.0,
          },
          {
            x: 10.0,
            y: 10.0,
            z: 0.0,
          },
        ],
        width: 7,
        distanceDisplayCondition: new DistanceDisplayCondition(near, far),
      });

      scene.primitives.add(polylines);
      scene.renderForSpecs();

      const boundingSphere = line._boundingVolumeWC;
      const center = boundingSphere.center;
      const radius = boundingSphere.radius;

      scene.camera.lookAt(
        center,
        new HeadingPitchRange(
          0.0,
          -CesiumMath.PI_OVER_TWO,
          radius + near - 10.0,
        ),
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
        new HeadingPitchRange(
          0.0,
          -CesiumMath.PI_OVER_TWO,
          radius + far + 10.0,
        ),
      );
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("renders with a distance display condition after creation", async function () {
      const near = 100.0;
      const far = 10000.0;

      const line = polylines.add({
        positions: [
          {
            x: 10.0,
            y: -10.0,
            z: 0.0,
          },
          {
            x: 10.0,
            y: 10.0,
            z: 0.0,
          },
        ],
        width: 7,
      });

      scene.primitives.add(polylines);
      scene.renderForSpecs();

      line.distanceDisplayCondition = new DistanceDisplayCondition(near, far);

      const boundingSphere = line._boundingVolumeWC;
      const center = boundingSphere.center;
      const radius = boundingSphere.radius;

      scene.camera.lookAt(
        center,
        new HeadingPitchRange(
          0.0,
          -CesiumMath.PI_OVER_TWO,
          radius + near - 10.0,
        ),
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
        new HeadingPitchRange(
          0.0,
          -CesiumMath.PI_OVER_TWO,
          radius + far + 10.0,
        ),
      );
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("changes polyline position size recreates vertex arrays", async function () {
      const positions = [];
      for (let i = 0; i < 20; ++i) {
        positions.push(
          {
            x: 0.0,
            y: 1000000.0,
            z: 0.0,
          },
          {
            x: 0.0,
            y: -1000000.0,
            z: 0.0,
          },
        );
      }
      const p = polylines.add({
        positions: positions,
      });

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      p.positions = positions;
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      positions.push({
        x: 0.0,
        y: 1000000.0,
        z: 0.0,
      });

      p.positions = positions;
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    });

    it("changes polyline width property", async function () {
      const p1 = polylines.add({
        positions: [
          {
            x: 0.0,
            y: -1000000.0,
            z: 0.0,
          },
          {
            x: 0.0,
            y: 1000000.0,
            z: 0.0,
          },
        ],
      });
      const p2 = polylines.add({
        positions: [
          {
            x: 0.0,
            y: -1000000.0,
            z: 0.0,
          },
          {
            x: 0.0,
            y: 1000000.0,
            z: 0.0,
          },
        ],
      });
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(polylines);
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      p1.width = 2;
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      p2.width = 2;
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);

      p1.width = 1;
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    });

    it("renders with model matrix", async function () {
      polylines.add({
        positions: [
          {
            x: 0.0,
            y: 0.0,
            z: 0.0,
          },
          {
            x: 0.0,
            y: 1.0,
            z: 0.0,
          },
        ],
      });

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
      scene.primitives.add(polylines);
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
      polylines.modelMatrix = Matrix4.fromUniformScale(
        1000000.0,
        polylines.modelMatrix,
      );
      expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual([
        0, 0, 0, 255,
      ]);
    });

    it("does not recreate vertex arrays when only the model matrix changes in 3D", function () {
      const line = polylines.add({
        positions: [
          new Cartesian3(0.0, 0.0, 0.0),
          new Cartesian3(0.0, 1.0, 0.0),
        ],
      });
      scene.primitives.add(polylines);
      scene.renderForSpecs();
      const vertexArray = polylines._vertexArrays[0].va;

      polylines.modelMatrix = Matrix4.fromTranslation(
        new Cartesian3(1000.0, 2000.0, 3000.0),
      );
      scene.renderForSpecs();

      expect(polylines._vertexArrays[0].va).toBe(vertexArray);
      const expected = BoundingSphere.transform(
        line._boundingVolume,
        polylines.modelMatrix,
        new BoundingSphere(),
      );
      expect(line._boundingVolumeWC).toEqual(expected);
      expect(scene.frameState.commandList[0].boundingVolume).toEqual(expected);
    });

    it("updates only the changed span in a polyline batch and replaces it on resize", async function () {
      const positions = [new Cartesian3(0, -1, 0), new Cartesian3(0, 1, 0)];
      for (let i = 0; i < 5; ++i) {
        polylines.add({ positions, width: i + 1 });
      }
      scene.primitives.add(polylines);
      scene.renderForSpecs();
      const buffer = polylines._gpuBatchBuffer;
      const upload = spyOn(buffer, "copyFromArrayView").and.callThrough();
      polylines.get(3).width = 8;
      polylines.get(1).width = 6;
      scene.renderForSpecs();
      expect(polylines._gpuBatchBuffer).toBe(buffer);
      expect(upload.calls.count()).toBe(1);
      const [data, offset] = upload.calls.first().args;
      expect(offset).toBe(64);
      expect(data.byteLength).toBe(3 * 64);
      const values = new Float32Array(5 * 16);
      await buffer.getBufferData(values);
      expect([
        values[0],
        values[16],
        values[32],
        values[48],
        values[64],
      ]).toEqual([1, 6, 3, 8, 5]);
      polylines.get(2).show = false;
      scene.renderForSpecs();
      expect(upload.calls.mostRecent().args[1]).toBe(128);
      expect(upload.calls.mostRecent().args[0].byteLength).toBe(64);
      polylines.add({ positions });
      scene.renderForSpecs();
      expect(buffer.isDestroyed()).toBeTrue();
      expect(polylines._gpuBatchBuffer.sizeInBytes).toBe(6 * 64);
    });

    it("updates distance display condition centers when the model matrix changes in 3D", function () {
      const line = polylines.add({
        positions: [
          new Cartesian3(0.0, -10.0, 0.0),
          new Cartesian3(0.0, 10.0, 0.0),
        ],
        distanceDisplayCondition: new DistanceDisplayCondition(0.0, 1000.0),
      });
      scene.primitives.add(polylines);
      scene.renderForSpecs();

      polylines.modelMatrix = Matrix4.fromTranslation(
        new Cartesian3(1.0e6, 2.0e6, 3.0e6),
      );
      scene.renderForSpecs();

      const encoded = EncodedCartesian3.fromCartesian(
        line._boundingVolumeWC.center,
      );
      const batchTable = polylines._batchTable;
      expect(
        batchTable.getBatchedAttribute(line._index, 2, new Cartesian3()),
      ).toEqual(encoded.high);
      const lowAndRadius = batchTable.getBatchedAttribute(
        line._index,
        3,
        new Cartesian4(),
      );
      expect(Cartesian3.fromCartesian4(lowAndRadius)).toEqualEpsilon(
        encoded.low,
        CesiumMath.EPSILON7,
      );
      expect(lowAndRadius.w).toEqualEpsilon(
        line._boundingVolumeWC.radius,
        CesiumMath.EPSILON7,
      );
    });

    it("recreates vertex arrays when the model matrix changes in 2D", function () {
      scene.mode = SceneMode.SCENE2D;
      polylines.add({
        positions: Cartesian3.fromDegreesArray([-50.0, -50.0, 50.0, -50.0]),
      });
      scene.primitives.add(polylines);
      scene.renderForSpecs();
      const vertexArray = polylines._vertexArrays[0].va;

      polylines.modelMatrix = Matrix4.fromUniformScale(2.0);
      scene.renderForSpecs();

      expect(polylines._vertexArrays[0].va).not.toBe(vertexArray);
    });

    it("recreates vertex arrays when switching modes after a model matrix change in 3D", function () {
      const line = polylines.add({
        positions: Cartesian3.fromDegreesArray([-50.0, -50.0, 50.0, -50.0]),
      });
      scene.primitives.add(polylines);
      scene.renderForSpecs();

      polylines.modelMatrix = Matrix4.fromUniformScale(2.0);
      scene.renderForSpecs();
      const vertexArray = polylines._vertexArrays[0].va;

      scene.mode = SceneMode.SCENE2D;
      scene.renderForSpecs();

      expect(polylines._vertexArrays[0].va).not.toBe(vertexArray);
      expect(line._modelMatrix).toEqual(polylines.modelMatrix);
    });

    it("does not recreate vertex arrays in 3D when wrapped segments change but the number of positions does not", function () {
      const positions = Cartesian3.fromDegreesArray([170.0, 0.0, -170.0, 0.0]);
      const line = polylines.add({ positions: positions });
      scene.primitives.add(polylines);
      scene.renderForSpecs();
      // The first position update switches the buffer to stream usage, which recreates the vertex arrays once.
      line.positions = positions.slice();
      scene.renderForSpecs();
      const segmentCount = line._segments.lengths.length;
      const vertexArray = polylines._vertexArrays[0].va;

      polylines.modelMatrix = Matrix4.fromRotation(
        Matrix3.fromRotationZ(CesiumMath.PI),
      );
      line.positions = positions.slice();
      scene.renderForSpecs();

      expect(line._segments.lengths.length).not.toEqual(segmentCount);
      expect(polylines._vertexArrays[0].va).toBe(vertexArray);
    });

    it("recreates vertex arrays in 2D when wrapped segments change", function () {
      scene.mode = SceneMode.SCENE2D;
      const positions = Cartesian3.fromDegreesArray([170.0, 0.0, -170.0, 0.0]);
      const line = polylines.add({ positions: positions });
      scene.primitives.add(polylines);
      scene.renderForSpecs();
      line.positions = positions.slice();
      scene.renderForSpecs();
      const segmentCount = line._segments.lengths.length;
      const vertexArray = polylines._vertexArrays[0].va;

      polylines.modelMatrix = Matrix4.fromRotation(
        Matrix3.fromRotationZ(CesiumMath.PI),
      );
      line.positions = positions.slice();
      scene.renderForSpecs();

      expect(line._segments.lengths.length).not.toEqual(segmentCount);
      expect(polylines._vertexArrays[0].va).not.toBe(vertexArray);
    });

    it("is picked", async function () {
      const p = polylines.add({
        positions: [
          {
            x: 0.0,
            y: -1000000.0,
            z: 0.0,
          },
          {
            x: 0.0,
            y: 1000000.0,
            z: 0.0,
          },
        ],
        id: "id",
      });

      scene.primitives.add(polylines);
      await scene.pickForSpecs().then(function (result) {
        expect(result.primitive).toEqual(p);
        expect(result.id).toEqual("id");
      });
    });

    it("can change pick id", async function () {
      const p = polylines.add({
        positions: [
          {
            x: 0.0,
            y: -1000000.0,
            z: 0.0,
          },
          {
            x: 0.0,
            y: 1000000.0,
            z: 0.0,
          },
        ],
        id: "id",
      });

      scene.primitives.add(polylines);
      await scene.pickForSpecs().then(function (result) {
        expect(result.primitive).toEqual(p);
        expect(result.id).toEqual("id");
      });

      p.id = "id2";

      await scene.pickForSpecs().then(function (result) {
        expect(result.primitive).toEqual(p);
        expect(result.id).toEqual("id2");
      });
    });

    it("is not picked (show === false)", async function () {
      polylines.add({
        positions: [
          {
            x: 0.0,
            y: -1000000.0,
            z: 0.0,
          },
          {
            x: 0.0,
            y: 1000000.0,
            z: 0.0,
          },
        ],
        show: false,
      });
      scene.primitives.add(polylines);

      expect(await scene.pickForSpecs()).toBeUndefined();
    });

    it("is not picked (alpha === 0.0)", async function () {
      const p = polylines.add({
        positions: [
          {
            x: 0.0,
            y: -1000000.0,
            z: 0.0,
          },
          {
            x: 0.0,
            y: 1000000.0,
            z: 0.0,
          },
        ],
      });
      p.material.uniforms.color.alpha = 0.0;
      scene.primitives.add(polylines);

      expect(await scene.pickForSpecs()).toBeUndefined();
    });

    it("does not equal undefined", function () {
      const polyline = polylines.add();
      expect(polyline).not.toEqual(undefined);
    });

    it("throws when accessing without an index", function () {
      expect(function () {
        polylines.get();
      }).toThrowDeveloperError();
    });

    it("computes bounding sphere in 3D", function () {
      const one = polylines.add({
        positions: [
          {
            x: 1.0,
            y: 2.0,
            z: 3.0,
          },
          {
            x: 2.0,
            y: 3.0,
            z: 4.0,
          },
        ],
      });
      const two = polylines.add({
        positions: [
          {
            x: 4.0,
            y: 5.0,
            z: 6.0,
          },
          {
            x: 2.0,
            y: 3.0,
            z: 4.0,
          },
        ],
      });
      const three = polylines.add({
        positions: [
          {
            x: 7.0,
            y: 8.0,
            z: 9.0,
          },
          {
            x: 2.0,
            y: 3.0,
            z: 4.0,
          },
        ],
      });

      scene.primitives.add(polylines);
      scene.render();
      const boundingVolume = scene.frameState.commandList[0].boundingVolume;

      expect(one._boundingVolume).toEqual(
        BoundingSphere.fromPoints(one.positions),
      );
      expect(two._boundingVolume).toEqual(
        BoundingSphere.fromPoints(two.positions),
      );
      expect(three._boundingVolume).toEqual(
        BoundingSphere.fromPoints(three.positions),
      );
      expect(boundingVolume).toEqual(
        BoundingSphere.union(
          BoundingSphere.union(one._boundingVolume, two._boundingVolume),
          three._boundingVolume,
        ),
      );
    });

    function testBoundingSphere() {
      const projection = scene.mapProjection;
      const ellipsoid = projection.ellipsoid;

      const one = polylines.add({
        positions: Cartesian3.fromDegreesArray([-50.0, -50.0, 50.0, -50.0]),
      });
      const two = polylines.add({
        positions: Cartesian3.fromDegreesArray([50.0, 50.0, -50.0, 50.0]),
      });

      scene.primitives.add(polylines);
      scene.render();
      const boundingVolume = scene.frameState.commandList[0].boundingVolume;

      let positions = one.positions;
      let projectedPositions = [];
      let i;
      for (i = 0; i < positions.length; ++i) {
        projectedPositions.push(
          projection.project(ellipsoid.cartesianToCartographic(positions[i])),
        );
      }
      let bs = BoundingSphere.fromPoints(projectedPositions);
      bs.center = new Cartesian3(bs.center.z, bs.center.x, bs.center.y);
      expect(one._boundingVolume2D.center).toEqualEpsilon(
        bs.center,
        CesiumMath.EPSILON8,
      );
      expect(one._boundingVolume2D.radius).toEqualEpsilon(
        bs.radius,
        CesiumMath.EPSILON12,
      );

      positions = two.positions;
      projectedPositions = [];
      for (i = 0; i < positions.length; ++i) {
        projectedPositions.push(
          projection.project(ellipsoid.cartesianToCartographic(positions[i])),
        );
      }
      bs = BoundingSphere.fromPoints(projectedPositions);
      bs.center = new Cartesian3(bs.center.z, bs.center.x, bs.center.y);
      expect(two._boundingVolume2D.center).toEqualEpsilon(
        bs.center,
        CesiumMath.EPSILON8,
      );
      expect(two._boundingVolume2D.radius).toEqualEpsilon(
        bs.radius,
        CesiumMath.EPSILON12,
      );

      const expected = BoundingSphere.union(
        one._boundingVolume2D,
        two._boundingVolume2D,
      );
      expect(boundingVolume.center).toEqualEpsilon(
        expected.center,
        CesiumMath.EPSILON8,
      );
      expect(boundingVolume.radius).toEqualEpsilon(
        expected.radius,
        CesiumMath.EPSILON8,
      );
    }

    it("computes bounding sphere in Columbus view", function () {
      scene.mode = SceneMode.COLUMBUS_VIEW;
      testBoundingSphere();
    });

    it("computes bounding sphere in 2D", function () {
      scene.mode = SceneMode.SCENE2D;
      testBoundingSphere();
    });

    it("computes optimized bounding volumes per material", function () {
      const one = polylines.add({
        positions: [
          {
            x: 1.0,
            y: 2.0,
            z: 3.0,
          },
          {
            x: 2.0,
            y: 3.0,
            z: 4.0,
          },
        ],
      });
      one.material.uniforms.color = new Color(1.0, 0.0, 0.0, 1.0);

      const two = polylines.add({
        positions: [
          {
            x: 2.0,
            y: 3.0,
            z: 4.0,
          },
          {
            x: 4.0,
            y: 5.0,
            z: 6.0,
          },
        ],
      });
      two.material.uniforms.color = new Color(0.0, 1.0, 0.0, 1.0);

      scene.primitives.add(polylines);
      scene.render();

      expect(scene.frameState.commandList[0].boundingVolume).toEqual(
        one._boundingVolume,
      );
      expect(scene.frameState.commandList[1].boundingVolume).toEqual(
        two._boundingVolume,
      );
    });

    it("isDestroyed", function () {
      expect(polylines.isDestroyed()).toEqual(false);
      polylines.destroy();
      expect(polylines.isDestroyed()).toEqual(true);
    });
  },
  "WebGL",
);
