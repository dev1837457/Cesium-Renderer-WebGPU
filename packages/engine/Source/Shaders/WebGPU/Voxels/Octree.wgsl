const OCTREE_INTERNAL: i32 = 0;
const OCTREE_LEAF: i32 = 1;
const OCTREE_LEAF_FROM_PARENT: i32 = 2;
const OCTREE_MAX_LEVELS: i32 = 32;

struct OctreeNodeData {
  index: i32,
  flag: i32,
}

struct TraversalData {
  coordinates: vec4i,
  parentIndex: i32,
}

struct TileAndUvCoordinate {
  coordinates: vec4i,
  uv: vec3f,
}

struct SampleData {
  megatextureIndex: i32,
  tileCoordinates: vec4i,
  tileUv: vec3f,
  inputCoordinate: vec3f,
  weight: f32,
}

struct OctreeSample {
  traversal: TraversalData,
  samples: array<SampleData, SAMPLE_COUNT>,
}

fn unpackOctreeIndex(value: vec2f) -> i32 {
  let bytes = vec2i(round(value * 255.0));
  return bytes.x + bytes.y * 256;
}

fn getOctreeNodeData(pixel: vec2i) -> OctreeNodeData {
  let height = i32(textureDimensions(octreeInternalNodes).y);
  let data = textureLoad(octreeInternalNodes, vec2i(pixel.x, height - 1 - pixel.y), 0);
  return OctreeNodeData(unpackOctreeIndex(data.xy), unpackOctreeIndex(data.zw));
}

fn getOctreeChildData(parent: i32, coordinate: vec3i) -> OctreeNodeData {
  let nodesPerRow = uniforms.octree.x;
  let childIndex = coordinate.z * 4 + coordinate.y * 2 + coordinate.x;
  return getOctreeNodeData(vec2i((parent % nodesPerRow) * 9 + 1 + childIndex, parent / nodesPerRow));
}

fn getOctreeParentIndex(index: i32) -> i32 {
  let nodesPerRow = uniforms.octree.x;
  return getOctreeNodeData(vec2i((index % nodesPerRow) * 9, index / nodesPerRow)).index;
}

fn getTileUv(coordinate: TileAndUvCoordinate, sampleCoordinates: vec4i) -> vec3f {
  let levelDifference = coordinate.coordinates.w - sampleCoordinates.w;
  let scale = exp2(-f32(levelDifference));
  let sampleOrigin = sampleCoordinates.xyz << vec3u(u32(levelDifference));
  let offset = vec3f(coordinate.coordinates.xyz - sampleOrigin);
  return clamp((coordinate.uv + offset) * scale, vec3f(0.0), vec3f(1.0));
}

fn addSampleCoordinates(coordinate: TileAndUvCoordinate, sample: SampleData) -> SampleData {
  var result = sample;
  if (ROOT_TILE_ONLY) {
    result.tileUv = coordinate.uv;
  } else {
    result.tileUv = getTileUv(coordinate, sample.tileCoordinates);
  }
  var inputCoordinate = result.tileUv * vec3f(uniforms.dimensions.xyz) + vec3f(uniforms.paddingBefore.xyz);
  METADATA_ORDER
  result.inputCoordinate = inputCoordinate;
  return result;
}

fn parentCoordinates(coordinates: vec4i) -> vec4i {
  return vec4i(coordinates.xyz / 2, coordinates.w - 1);
}

fn getLeafSamples(node: OctreeNodeData, coordinates: vec4i) -> array<SampleData, SAMPLE_COUNT> {
  var samples: array<SampleData, SAMPLE_COUNT>;
  LOAD_LEAF_SAMPLES
  return samples;
}

fn traverseOctreeDownward(destination: vec4i, traversal: ptr<function, TraversalData>) -> OctreeNodeData {
  var child = OctreeNodeData(0, OCTREE_LEAF);
  for (var i = 0; i < OCTREE_MAX_LEVELS; i++) {
    let level = (*traversal).coordinates.w + 1;
    let difference = max(destination.w - level, 0);
    let coordinate = destination.xyz >> vec3u(u32(difference));
    (*traversal).coordinates = vec4i(coordinate, level);
    child = getOctreeChildData((*traversal).parentIndex, coordinate & vec3i(1));
    if (child.flag != OCTREE_INTERNAL) {
      break;
    }
    (*traversal).parentIndex = child.index;
  }
  return child;
}

fn sampleOctree(coordinates: TileAndUvCoordinate, traversal: TraversalData, node: OctreeNodeData) -> OctreeSample {
  var samples = getLeafSamples(node, traversal.coordinates);
  for (var i = 0; i < SAMPLE_COUNT; i++) {
    samples[i] = addSampleCoordinates(coordinates, samples[i]);
  }
  return OctreeSample(traversal, samples);
}

fn traverseOctreeFromBeginning(coordinate: TileAndUvCoordinate) -> OctreeSample {
  var traversal = TraversalData(vec4i(0), 0);
  var node = getOctreeNodeData(vec2i(0));
  if (!ROOT_TILE_ONLY && node.flag != OCTREE_LEAF) {
    node = traverseOctreeDownward(coordinate.coordinates, &traversal);
  }
  return sampleOctree(coordinate, traversal, node);
}

fn insideTile(destination: vec4i, current: vec4i) -> bool {
  let difference = destination.w - current.w;
  return difference >= 0 && all((destination.xyz >> vec3u(u32(difference))) == current.xyz);
}

fn traverseOctreeFromExisting(coordinate: TileAndUvCoordinate, previous: OctreeSample) -> OctreeSample {
  var traversal = previous.traversal;
  if (ROOT_TILE_ONLY || insideTile(coordinate.coordinates, traversal.coordinates)) {
    var result = previous;
    for (var i = 0; i < SAMPLE_COUNT; i++) {
      result.samples[i] = addSampleCoordinates(coordinate, result.samples[i]);
    }
    return result;
  }
  for (var i = 0; i < OCTREE_MAX_LEVELS; i++) {
    traversal.coordinates = parentCoordinates(traversal.coordinates);
    if (insideTile(coordinate.coordinates, traversal.coordinates)) {
      break;
    }
    traversal.parentIndex = getOctreeParentIndex(traversal.parentIndex);
  }
  let node = traverseOctreeDownward(coordinate.coordinates, &traversal);
  return sampleOctree(coordinate, traversal, node);
}
