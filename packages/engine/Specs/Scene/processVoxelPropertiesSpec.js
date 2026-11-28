import { Cartesian3 } from "@cesium/core";
import {
  Cesium3DTilesVoxelProvider,
  CustomShader,
  VoxelPrimitive,
} from "../../index.js";
import { createWebGPUScene } from "../../../../Specs/createScene.js";
import {
  expectWebGPUPixels,
  readWebGPUScenePixels,
  withWebGPUValidation,
} from "../../../../Specs/webgpu.js";
import pollToPromise from "../../../../Specs/pollToPromise.js";

describe("Scene/processVoxelProperties", function () {
  let scene;
  let provider;

  beforeAll(async function () {
    scene = await createWebGPUScene();
    provider = await Cesium3DTilesVoxelProvider.fromUrl(
      "./Data/Cesium3DTiles/Voxel/VoxelMultiAttribute3DTiles/tileset.json",
    );
  });

  afterAll(function () {
    scene?.destroyForSpecs();
  });

  it("reads each metadata property and its statistics in a voxel shader", async function () {
    scene.camera.position = new Cartesian3(-10.0, -10.0, -10.0);
    scene.camera.direction = new Cartesian3(1.0, 1.0, 1.0);
    const customShader = new CustomShader({
      fragmentShaderText: `
        fn fragmentMain(fsInput: FragmentInput, material: ptr<function, ModelMaterial>) {
          let metadata = fsInput.metadata;
          let statistics = fsInput.metadataStatistics;
          let expected = statistics.a.min == 0.0 && statistics.b.min == 0.5 && statistics.c.max == 1.0;
          let color = vec3f(metadata.a, metadata.b, metadata.c);
          (*material).diffuse = select(vec3f(1.0, 0.0, 0.0), color, expected);
          (*material).alpha = 1.0;
        }
      `,
    });
    try {
      const primitive = scene.primitives.add(
        new VoxelPrimitive({ provider, customShader }),
      );
      await withWebGPUValidation(scene.context, async () => {
        await pollToPromise(() => {
          scene.renderForSpecs();
          return primitive._drawCommand !== undefined;
        });
      });
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [0, 128, 255, 255],
        1,
      );
    } finally {
      scene.primitives.removeAll();
      customShader.destroy();
    }
  });
});
