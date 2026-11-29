import {
  BoundingSphere,
  DeveloperError,
  IndexDatatype,
  Matrix4,
  PrimitiveType,
  clone,
  defined,
} from "@cesium/core";
import Buffer from "../../Renderer/Buffer.js";
import BufferUsage from "../../Renderer/BufferUsage.js";
import DrawCommand from "../../Renderer/DrawCommand.js";
import RenderState from "../../Renderer/RenderState.js";
import SceneMode from "../SceneMode.js";
import ShadowMode from "../ShadowMode.js";
import ClassificationModelDrawCommand from "./ClassificationModelDrawCommand.js";
import ModelDrawCommand from "./ModelDrawCommand.js";
import VertexArray from "../../Renderer/VertexArray.js";
import createModelEdgeShaderProgram from "./ModelEdgeShaderProgram.js";
import createModelShaderProgram from "./ModelShaderProgram.js";
import ModelUtility from "./ModelUtility.js";
import VertexAttributeSemantic from "../VertexAttributeSemantic.js";

/**
 * Internal functions to build draw commands for models.
 *
 * (The core of these functions was taken from `buildDrawCommand.js´,
 * as of commit hash 7b93161da1cc03bdc796b204e7aa51fb7acebf04)
 *
 * @private
 */
function ModelDrawCommands() {}

/**
 * Builds the {@link ModelDrawCommand} for a {@link ModelRuntimePrimitive}
 * using its render resources. If the model classifies another asset, it
 * builds a {@link ClassificationModelDrawCommand} instead.
 *
 * @param {PrimitiveRenderResources} primitiveRenderResources The render resources for a primitive.
 * @param {FrameState} frameState The frame state for creating GPU resources.
 * @returns {ModelDrawCommand|ClassificationModelDrawCommand} The generated ModelDrawCommand or ClassificationModelDrawCommand.
 *
 * @private
 */
ModelDrawCommands.buildModelDrawCommand = function (
  primitiveRenderResources,
  frameState,
) {
  const shaderProgram = createShaderProgram(
    primitiveRenderResources,
    frameState,
  );

  const command = buildDrawCommandForModel(
    primitiveRenderResources,
    shaderProgram,
    frameState,
  );

  const model = primitiveRenderResources.model;
  const hasClassification = defined(model.classificationType);
  if (hasClassification) {
    return new ClassificationModelDrawCommand({
      primitiveRenderResources: primitiveRenderResources,
      command: command,
    });
  }

  return new ModelDrawCommand({
    primitiveRenderResources: primitiveRenderResources,
    command: command,
  });
};

/**
 * @private
 */
function createShaderProgram(primitiveRenderResources, frameState) {
  const model = primitiveRenderResources.model;
  const shaderProgram = createModelShaderProgram(
    primitiveRenderResources,
    frameState,
  );
  const edgeGeometry = primitiveRenderResources.edgeGeometry;
  if (defined(edgeGeometry)) {
    edgeGeometry.shaderProgram = createModelEdgeShaderProgram(
      primitiveRenderResources,
      frameState.context,
      "edge",
    );
    edgeGeometry.mrtShaderProgram = createModelEdgeShaderProgram(
      primitiveRenderResources,
      frameState.context,
      "edgeMrt",
    );
    model._pipelineResources.push(
      edgeGeometry.shaderProgram,
      edgeGeometry.mrtShaderProgram,
    );
  }
  model._pipelineResources.push(shaderProgram);
  return shaderProgram;
}

/**
 * Builds the {@link DrawCommand} that serves as the basis for either creating
 * a {@link ModelDrawCommand} or a {@link ModelRuntimePrimitive}
 *
 * @param {PrimitiveRenderResources} primitiveRenderResources The render resources for a primitive.
 * @param {ShaderProgram} shaderProgram The shader program
 * @param {FrameState} frameState The frame state for creating GPU resources.
 *
 * @returns {DrawCommand} The generated DrawCommand, to be passed to
 * the ModelDrawCommand or ClassificationModelDrawCommand
 *
 * @private
 */
function buildDrawCommandForModel(
  primitiveRenderResources,
  shaderProgram,
  frameState,
) {
  const sourceIndices = getIndexBuffer(primitiveRenderResources);
  const pointCloudQuads = shaderProgram.pointCloudQuads;
  const instanceCount = primitiveRenderResources.instanceCount;
  // Ordinary point clouds advance their attributes once per quad instance.
  // Indexed points and glTF instances instead use actual quad vertex indices
  // so the source point and the model instance remain independent.
  const pointStrip =
    pointCloudQuads && sourceIndices === undefined && !instanceCount;
  const expandedPoints = pointCloudQuads && !pointStrip;

  const position = ModelUtility.getAttributeBySemantic(
    primitiveRenderResources.runtimePrimitive.primitive,
    VertexAttributeSemantic.POSITION,
  );
  const context = frameState.context;
  const indexBuffer = expandedPoints
    ? createPointQuadIndices(
        context,
        sourceIndices,
        position.count,
        primitiveRenderResources.count,
      )
    : sourceIndices;
  let vertexArray;
  try {
    vertexArray = new VertexArray({
      context: context,
      indexBuffer: indexBuffer,
      compactStaticAttributes: true,
      numberOfVertices: position?.count,
      verticesPerSource: expandedPoints ? 4 : 1,
      instanceCount: pointStrip ? position?.count : instanceCount,
      attributes: primitiveRenderResources.attributes
        .filter((attribute) =>
          shaderProgram.vertexAttributeLocations.has(attribute.index),
        )
        .map((attribute) => ({
          ...attribute,
          index: shaderProgram.vertexAttributeLocations.get(attribute.index),
          instanceDivisor:
            pointStrip && attribute.value === undefined
              ? 1
              : attribute.instanceDivisor,
        })),
    });
  } catch (error) {
    if (expandedPoints) {
      indexBuffer.destroy();
    }
    throw error;
  }

  const model = primitiveRenderResources.model;
  model._pipelineResources.push(vertexArray);

  if (expandedPoints) {
    const statistics = model.statistics;
    statistics.addBuffer(indexBuffer, false);
    for (let i = 0; i < vertexArray.numberOfAttributes; i++) {
      const buffer = vertexArray.getAttribute(i).vertexBuffer;
      if (buffer !== undefined) {
        statistics.addBuffer(buffer, buffer.hasCpuCopy);
      }
    }
  }

  const pass = primitiveRenderResources.alphaOptions.pass;
  const sceneGraph = model.sceneGraph;

  const is3D = frameState.mode === SceneMode.SCENE3D;
  let modelMatrix, boundingSphere;

  if (!is3D && !frameState.scene3DOnly && model._projectTo2D) {
    modelMatrix = Matrix4.multiplyTransformation(
      sceneGraph._computedModelMatrix,
      primitiveRenderResources.runtimeNode.computedTransform,
      new Matrix4(),
    );

    const runtimePrimitive = primitiveRenderResources.runtimePrimitive;
    boundingSphere = runtimePrimitive.boundingSphere2D;
  } else {
    const computedModelMatrix = is3D
      ? sceneGraph._computedModelMatrix
      : sceneGraph._computedModelMatrix2D;

    modelMatrix = Matrix4.multiplyTransformation(
      computedModelMatrix,
      primitiveRenderResources.runtimeNode.computedTransform,
      new Matrix4(),
    );

    boundingSphere = BoundingSphere.transform(
      primitiveRenderResources.boundingSphere,
      modelMatrix,
    );
  }

  // Initialize render state with default values
  let renderState = clone(
    RenderState.fromCache(primitiveRenderResources.renderStateOptions),
    true,
  );

  renderState.cull.face = ModelUtility.getCullFace(
    modelMatrix,
    primitiveRenderResources.primitiveType,
  );
  renderState = RenderState.fromCache(renderState);

  const hasClassification = defined(model.classificationType);
  const castShadows = hasClassification
    ? false
    : ShadowMode.castShadows(model.shadows);
  const receiveShadows = hasClassification
    ? false
    : ShadowMode.receiveShadows(model.shadows);
  // Pick IDs are only added to specific draw commands for classification.
  // This behavior is handled by ClassificationModelDrawCommand.
  const pickId = hasClassification
    ? undefined
    : primitiveRenderResources.pickId;
  const snapId = hasClassification
    ? undefined
    : primitiveRenderResources.snapId;

  const command = new DrawCommand({
    boundingVolume: boundingSphere,
    modelMatrix: modelMatrix,
    uniformMap: primitiveRenderResources.uniformMap,
    renderState: renderState,
    vertexArray: vertexArray,
    shaderProgram: shaderProgram,
    cull: model.cull,
    pass: pass,
    count: pointStrip
      ? 4
      : expandedPoints
        ? indexBuffer.numberOfIndices
        : primitiveRenderResources.count,
    owner: model,
    pickId: pickId,
    snapId: snapId,
    pickMetadataAllowed: true,
    instanceCount: pointStrip ? primitiveRenderResources.count : instanceCount,
    primitiveType: pointStrip
      ? PrimitiveType.TRIANGLE_STRIP
      : expandedPoints
        ? PrimitiveType.TRIANGLES
        : primitiveRenderResources.primitiveType,
    debugShowBoundingVolume: model.debugShowBoundingVolume,
    castShadows: castShadows,
    receiveShadows: receiveShadows,
  });
  return command;
}

function createPointQuadIndices(context, source, vertexCount, pointCount) {
  let indices;
  if (source !== undefined) {
    indices =
      source.bytesPerIndex === 2
        ? new Uint16Array(source.numberOfIndices)
        : new Uint32Array(source.numberOfIndices);
    source.copyCpuData(indices);
  }
  const quads = IndexDatatype.createTypedArray(vertexCount * 4, pointCount * 6);
  for (let point = 0; point < pointCount; point++) {
    const base = 4 * (indices?.[point] ?? point);
    const start = point * 6;
    quads[start] = base;
    quads[start + 1] = base + 1;
    quads[start + 2] = base + 2;
    quads[start + 3] = base + 2;
    quads[start + 4] = base + 1;
    quads[start + 5] = base + 3;
  }
  return Buffer.createIndexBuffer({
    context,
    typedArray: quads,
    usage: BufferUsage.STATIC_DRAW,
    indexDatatype: IndexDatatype.fromTypedArray(quads),
  });
}

/**
 * @private
 */
function getIndexBuffer(primitiveRenderResources) {
  const wireframeIndexBuffer = primitiveRenderResources.wireframeIndexBuffer;
  if (defined(wireframeIndexBuffer)) {
    return wireframeIndexBuffer;
  }

  const indices = primitiveRenderResources.indices;
  if (!defined(indices)) {
    return undefined;
  }

  //>>includeStart('debug', pragmas.debug);
  if (!defined(indices.buffer)) {
    throw new DeveloperError("Indices must be provided as a Buffer");
  }
  //>>includeEnd('debug');

  return indices.buffer;
}

export default ModelDrawCommands;
