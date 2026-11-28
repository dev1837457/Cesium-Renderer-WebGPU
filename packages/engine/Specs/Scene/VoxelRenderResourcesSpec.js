import { VoxelPrimitive, VoxelRenderResources } from "../../index.js";
import { createWebGPUScene } from "../../../../Specs/createScene.js";
import pollToPromise from "../../../../Specs/pollToPromise.js";

describe("Scene/VoxelRenderResources", function () {
  let scene;

  beforeEach(async function () {
    scene = await createWebGPUScene();
  });

  afterEach(function () {
    scene?.destroyForSpecs();
  });

  it("reserves one intersection for the shape and one for scene depth", async function () {
    const primitive = scene.primitives.add(new VoxelPrimitive());
    await pollToPromise(() => {
      scene.renderForSpecs();
      return primitive._traversal?.isRenderable(primitive._traversal.rootNode);
    });
    const resources = new VoxelRenderResources(primitive);
    expect(resources.uniformMap).toBeDefined();
    expect(resources.sampleCount).toBe(1);
    expect(resources.intersectionCount).toBe(2);
    primitive.depthTest = false;
    expect(new VoxelRenderResources(primitive).intersectionCount).toBe(1);
  });
});
