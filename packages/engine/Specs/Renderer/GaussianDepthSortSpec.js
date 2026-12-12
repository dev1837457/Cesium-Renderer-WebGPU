import { Matrix4 } from "@cesium/core";
import { Buffer, GaussianDepthSort } from "../../index.js";
import { createWebGPUContext } from "../../../../Specs/createContext.js";

describe(
  "Renderer/GaussianDepthSort",
  function () {
    it("sorts signed depths and equal keys stably across groups and camera changes", async function () {
      const context = await createWebGPUContext();
      const count = 1027;
      const points = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        points[3 * i] = (i * 39) % 13;
        points[3 * i + 2] = (((i * 23) % 127) - 63) / 4;
      }
      const target = Buffer.createVertexBuffer({
        context,
        sizeInBytes: count * 4,
        storage: true,
      });
      const sort = new GaussianDepthSort(
        context,
        points,
        count,
        target._getBuffer(),
      );
      try {
        for (const sign of [1, -1]) {
          const modelView = Matrix4.clone(Matrix4.IDENTITY);
          modelView[10] = sign;
          modelView[14] = 2;
          const expected = Array.from({ length: count }, (_, i) => i).sort(
            (a, b) => sign * (points[a * 3 + 2] - points[b * 3 + 2]),
          );
          context.beginFrame();
          sort.sort(context, modelView);
          context.endFrame();
          const actual = new Uint32Array(count);
          await target.getBufferData(actual);
          expect(Array.from(actual)).toEqual(expected);
        }
      } finally {
        sort.destroy();
        target.destroy();
        context.destroyForSpecs();
      }
    });
  },
  "WebGL",
);
