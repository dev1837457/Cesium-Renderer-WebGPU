import {
  ArcType,
  Cartesian2,
  Cartesian3,
  Color,
  ColorGeometryInstanceAttribute,
  GeometryInstance,
  PolylineGeometry,
} from "@cesium/core";
import { Appearance, PolylineColorAppearance, Primitive } from "../../index.js";
import { createWebGPUScene } from "../../../../Specs/createScene.js";
import {
  expectWebGPUPixels,
  readWebGPUScenePixels,
} from "../../../../Specs/webgpu.js";

describe(
  "Scene/PolylineColorAppearance",
  function () {
    let scene;
    let primitive;

    beforeAll(async function () {
      scene = await createWebGPUScene();
      scene.primitives.destroyPrimitives = false;
    });

    afterAll(function () {
      scene.destroyForSpecs();
    });

    afterEach(function () {
      scene.primitives.removeAll();
      primitive = primitive && !primitive.isDestroyed() && primitive.destroy();
    });

    it("constructor", function () {
      const a = new PolylineColorAppearance();

      expect(a.material).not.toBeDefined();
      expect(a.vertexShaderSource).toBeDefined();
      expect(a.fragmentShaderSource).toBeDefined();
      expect(a.renderState).toEqual(
        Appearance.getDefaultRenderState(true, false),
      );
      expect(a.vertexFormat).toEqual(PolylineColorAppearance.VERTEX_FORMAT);
      expect(a.translucent).toEqual(true);
      expect(a.closed).toEqual(false);
    });

    it("renders and picks", async function () {
      primitive = new Primitive({
        geometryInstances: new GeometryInstance({
          id: "polyline",
          geometry: new PolylineGeometry({
            positions: [
              new Cartesian3(0.0, -1000000.0, 0.0),
              new Cartesian3(0.0, 1000000.0, 0.0),
            ],
            width: 10.0,
            vertexFormat: PolylineColorAppearance.VERTEX_FORMAT,
            arcType: ArcType.NONE,
          }),
          attributes: {
            color: ColorGeometryInstanceAttribute.fromColor(
              new Color(1.0, 1.0, 0.0, 1.0),
            ),
          },
        }),
        appearance: new PolylineColorAppearance({
          translucent: false,
        }),
        asynchronous: false,
      });

      scene.camera.setView({
        destination: new Cartesian3(8000000.0, 0.0, 0.0),
        orientation: {
          direction: Cartesian3.negate(Cartesian3.UNIT_X, new Cartesian3()),
          up: Cartesian3.UNIT_Z,
        },
      });
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.primitives.add(primitive);
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 255, 0, 255],
      );
      const hit = await scene.pickAsync(Cartesian2.ZERO);
      expect(hit.primitive).toBe(primitive);
      expect(hit.id).toBe("polyline");
    });
  },
  "WebGPU",
);
