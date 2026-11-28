/**
 * Describes which voxel data and intersections a draw program needs.
 * @private
 */
function VoxelRenderResources(primitive) {
  const clipping = primitive._clippingPlanes;
  this.uniformMap = primitive._uniformMap;
  this.sampleCount = primitive._traversal._sampleCount;
  this.clippingCount = clipping?.enabled ? clipping.length : 0;
  this.clipsUnion = this.clippingCount > 1 && clipping.unionClippingRegions;
  this.clippingIndex = primitive._shape.shaderMaximumIntersectionsLength;

  const clippingIntervals =
    this.clippingCount === 0 ? 0 : this.clipsUnion ? 2 : 1;
  this.depthIndex = this.clippingIndex + clippingIntervals;
  this.intersectionCount = this.depthIndex + Number(primitive._depthTest);
}

export default VoxelRenderResources;
