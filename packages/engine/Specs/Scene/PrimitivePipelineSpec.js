import {
  BoundingSphere,
  BoxGeometry,
  Cartesian3,
  ComponentDatatype,
  GeographicProjection,
  Geometry,
  GeometryAttribute,
  GeometryAttributes,
  GeometryInstance,
  Matrix4,
  PrimitiveType,
} from "@cesium/core";
import { PrimitivePipeline } from "../../index.js";

describe(
  "Scene/PrimitivePipeline",
  function () {
    it("projects repeated line endpoints once without merging colors or times", function () {
      const xyz = new Float64Array([
        6378137, 1, 0, 6378137, 2, 0,
        6378137, 2, 0, 6378137, 2, 0,
        6378137, 0, 0, 6378137, -0, 0,
        6378137, -0, 0, 6378137, -0, 0,
      ]);
      const original = xyz.slice();
      const times = Float32Array.from({ length: 16 }, (_, i) => i);
      const colors = Uint8Array.from({ length: 32 }, (_, i) => i);
      const projection = new GeographicProjection();

      function combine(reuseLinePage) {
        const geometry = new Geometry({
          attributes: {
            position: new GeometryAttribute({
              componentDatatype: ComponentDatatype.DOUBLE,
              componentsPerAttribute: 3,
              values: xyz,
            }),
            st: new GeometryAttribute({
              componentDatatype: ComponentDatatype.FLOAT,
              componentsPerAttribute: 2,
              values: times,
            }),
            color: new GeometryAttribute({
              componentDatatype: ComponentDatatype.UNSIGNED_BYTE,
              componentsPerAttribute: 4,
              normalize: true,
              values: colors,
            }),
          },
          primitiveType: PrimitiveType.LINES,
          boundingSphere: BoundingSphere.fromVertices(xyz),
        });
        return PrimitivePipeline.combineGeometry({
          instances: [new GeometryInstance({ geometry })],
          projection,
          modelMatrix: Matrix4.clone(Matrix4.IDENTITY),
          elementIndexUintSupported: true,
          scene3DOnly: false,
          reuseLinePage,
        }).geometries[0];
      }

      const reference = combine(false);
      const project = spyOn(projection, "project").and.callThrough();
      const page = combine(true);
      expect(project).toHaveBeenCalledTimes(4);
      expect(page.attributes.batchId).toBeUndefined();
      expect(page.attributes.st.values).toBe(times);
      expect(page.attributes.color.values).toBe(colors);
      expect(xyz).toEqual(original);
      expect(page.boundingSphereCV).toEqual(reference.boundingSphereCV);
      for (const name of Object.keys(page.attributes)) {
        expect(page.attributes[name]).toEqual(reference.attributes[name]);
      }
    });

    it("can pack and unpack geometry", function () {
      const boxGeometry = BoxGeometry.createGeometry(
        BoxGeometry.fromDimensions({
          dimensions: new Cartesian3(1, 2, 3),
        }),
      );

      const boxGeometry2 = BoxGeometry.createGeometry(
        BoxGeometry.fromDimensions({
          dimensions: new Cartesian3(3, 4, 7),
        }),
      );

      const geometryToPack = [boxGeometry, boxGeometry2];
      const transferableObjects = [];
      const results = PrimitivePipeline.packCreateGeometryResults(
        geometryToPack,
        transferableObjects,
      );
      const unpackedGeometry =
        PrimitivePipeline.unpackCreateGeometryResults(results);

      expect(transferableObjects.length).toBe(1);
      expect(geometryToPack).toEqual(unpackedGeometry);
    });

    it("can pack and unpack geometry without indices", function () {
      const attributes = new GeometryAttributes();
      attributes.position = new GeometryAttribute({
        componentDatatype: ComponentDatatype.FLOAT,
        componentsPerAttribute: 3,
        values: new Float32Array([1, 2, 3, 4, 5, 6]),
      });

      const geometry = new Geometry({
        attributes: attributes,
        indices: undefined,
        primitiveType: PrimitiveType.POINTS,
        boundingSphere: BoundingSphere.fromVertices(attributes.position.values),
      });

      const geometryToPack = [geometry];
      const transferableObjects = [];
      const results = PrimitivePipeline.packCreateGeometryResults(
        geometryToPack,
        transferableObjects,
      );
      const unpackedGeometry =
        PrimitivePipeline.unpackCreateGeometryResults(results);

      expect(transferableObjects.length).toBe(1);
      expect(geometryToPack).toEqual(unpackedGeometry);
    });
  },
  "WebGL",
);
