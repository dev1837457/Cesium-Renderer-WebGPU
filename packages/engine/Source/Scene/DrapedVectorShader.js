import drapedPolygon from "../Shaders/WebGPU/DrapedPolygon.js";
import drapedPolyline from "../Shaders/WebGPU/DrapedPolyline.js";
import drapedVector from "../Shaders/WebGPU/DrapedVector.js";

const polygonTextures = [
  ["vectorPolygonEdges", "u_vectorPolygonEdgeTexture"],
  ["vectorPolygonIndices", "u_vectorPolygonEdgePrimitiveIndicesTexture"],
  ["vectorPolygonGrid", "u_vectorPolygonGridCellIndicesTexture"],
];

const polylineTextures = [
  ["vectorPolylineSegments", "u_vectorSegmentTexture"],
  ["vectorWidths", "u_vectorWidthTexture"],
  ["vectorPolylineIndices", "u_vectorSegmentPrimitiveIndicesTexture"],
  ["vectorPolylineGrid", "u_vectorGridCellIndicesTexture"],
];

/** @private */
function createDrapedVectorShader(hasPolygons, hasPolylines, firstBinding) {
  const textures = [
    ["vectorColors", "u_vectorColorTexture"],
    ["vectorPickColors", "u_vectorPickColorTexture", true],
  ];
  if (hasPolygons) {
    textures.push(...polygonTextures);
  }
  if (hasPolylines) {
    textures.push(...polylineTextures);
  }
  const entries = textures.map(([name, uniform, pickOnly], index) => ({
    name,
    uniform,
    pickOnly: pickOnly === true,
    binding: firstBinding + index,
  }));
  const composite = drapedVector
    .replace(
      "DRAPED_POLYGONS",
      hasPolygons ? "layer = drapePolygons(uv, layer);" : "",
    )
    .replace(
      "DRAPED_POLYLINES",
      hasPolylines ? "layer = drapePolylines(uv, positionEC, layer);" : "",
    );
  const source = [
    composite,
    hasPolygons ? drapedPolygon : "",
    hasPolylines ? drapedPolyline : "",
  ].join("\n");
  return { entries, source, hasPolylines };
}

export default createDrapedVectorShader;
