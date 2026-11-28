import { PrimitiveType, combine } from "@cesium/core";
import {
  GltfLoader,
  ModelStatistics,
  Resource,
  ResourceCache,
  ShaderBuilder,
  WireframePipelineStage,
} from "../../../index.js";
import createScene from "../../../../../Specs/createScene.js";
import ShaderBuilderTester from "../../../../../Specs/ShaderBuilderTester.js";
import waitForLoaderProcess from "../../../../../Specs/waitForLoaderProcess.js";

describe(
  "Scene/Model/WireframePipelineStage",
  function () {
    const boxTexturedBinary =
      "./Data/Models/glTF-2.0/BoxTextured/glTF-Binary/BoxTextured.glb";

    const resources = [];
    const gltfLoaders = [];

    let scene;
    beforeAll(function () {
      scene = createScene();
    });

    afterAll(function () {
      scene.destroyForSpecs();
    });

    function cleanup(resourcesArray) {
      for (let i = 0; i < resourcesArray.length; i++) {
        const resource = resourcesArray[i];
        if (!resource.isDestroyed()) {
          resource.destroy();
        }
      }
      resourcesArray.length = 0;
    }

    afterEach(function () {
      cleanup(resources);
      cleanup(gltfLoaders);
      ResourceCache.clearForSpecs();
    });

    function getOptions(gltfPath, options) {
      const resource = new Resource({
        url: gltfPath,
      });

      return combine(options, {
        gltfResource: resource,
        incrementallyLoadTextures: false, // Default to false if not supplied
      });
    }

    async function loadGltf(gltfPath, scene, options) {
      const gltfLoader = new GltfLoader(getOptions(gltfPath, options));
      gltfLoaders.push(gltfLoader);
      await gltfLoader.load();
      await waitForLoaderProcess(gltfLoader, scene);
      return gltfLoader;
    }

    function mockRenderResources(primitive) {
      return {
        indices: primitive.indices,
        count: primitive.indices.count,
        primitiveType: primitive.primitiveType,
        wireframeIndexBuffer: undefined,
        model: {
          _pipelineResources: resources,
          statistics: new ModelStatistics(),
        },
        shaderBuilder: new ShaderBuilder(),
      };
    }

    it("adds define to shader", function () {
      return loadGltf(boxTexturedBinary, scene).then(function (gltfLoader) {
        const components = gltfLoader.components;
        const node = components.nodes[1];
        const primitive = node.primitives[0];
        const frameState = scene.frameState;

        const renderResources = mockRenderResources(primitive);
        const shaderBuilder = renderResources.shaderBuilder;

        WireframePipelineStage.process(renderResources, primitive, frameState);

        ShaderBuilderTester.expectHasFragmentDefines(shaderBuilder, [
          "HAS_WIREFRAME",
        ]);
      });
    });

    it("creates wireframe indices from a buffer", function () {
      return loadGltf(boxTexturedBinary, scene).then(function (gltfLoader) {
        const components = gltfLoader.components;
        const node = components.nodes[1];
        const primitive = node.primitives[0];
        const frameState = scene.frameState;

        const renderResources = mockRenderResources(primitive);

        expect(renderResources.count).toBe(36);
        expect(renderResources.primitiveType).toBe(PrimitiveType.TRIANGLES);

        WireframePipelineStage.process(renderResources, primitive, frameState);

        const wireframeIndexBuffer = renderResources.wireframeIndexBuffer;
        const model = renderResources.model;
        expect(wireframeIndexBuffer).toBeDefined();
        expect(model._pipelineResources).toEqual([wireframeIndexBuffer]);
        expect(model.statistics.geometryByteLength).toBe(
          wireframeIndexBuffer.sizeInBytes,
        );
        expect(renderResources.primitiveType).toBe(PrimitiveType.LINES);
        expect(renderResources.count).toBe(72);
      });
    });

    it("creates wireframe indices from a typed array", function () {
      const options = {
        loadIndicesForWireframe: true,
      };
      return loadGltf(boxTexturedBinary, scene, options).then(
        function (gltfLoader) {
          const components = gltfLoader.components;
          const node = components.nodes[1];
          const primitive = node.primitives[0];
          const frameState = scene.frameState;

          const renderResources = mockRenderResources(primitive);

          expect(renderResources.count).toBe(36);
          expect(renderResources.primitiveType).toBe(PrimitiveType.TRIANGLES);

          WireframePipelineStage.process(
            renderResources,
            primitive,
            frameState,
          );

          const wireframeIndexBuffer = renderResources.wireframeIndexBuffer;
          const model = renderResources.model;
          expect(wireframeIndexBuffer).toBeDefined();
          expect(model._pipelineResources).toEqual([wireframeIndexBuffer]);
          expect(model.statistics.geometryByteLength).toBe(
            wireframeIndexBuffer.sizeInBytes,
          );

          expect(renderResources.primitiveType).toBe(PrimitiveType.LINES);
          expect(renderResources.count).toBe(72);
        },
      );
    });
  },
  "WebGL",
);
