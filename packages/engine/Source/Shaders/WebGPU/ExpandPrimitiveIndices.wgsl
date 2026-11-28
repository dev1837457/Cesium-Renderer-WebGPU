struct IndexExpansion {
  offset: u32,
  count: u32,
  elementsPerWord: u32,
  triangleFan: u32,
  dispatchStride: u32,
  padding0: u32,
  padding1: u32,
  padding2: u32,
}

@group(0) @binding(0) var<uniform> expansion: IndexExpansion;
@group(0) @binding(1) var<storage, read> inputIndices: array<u32>;
@group(0) @binding(2) var<storage, read_write> outputIndices: array<u32>;

fn indexAt(index: u32) -> u32 {
  let address = expansion.offset + index;
  if expansion.elementsPerWord == 1u {
    return inputIndices[address];
  }
  let pair = inputIndices[address / 2u];
  return (pair >> (16u * (address % 2u))) & 65535u;
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let index = id.x + id.y * expansion.dispatchStride;
  if expansion.triangleFan != 0u {
    if index < expansion.count - 2u {
      let start = index * 3u;
      outputIndices[start] = indexAt(0u);
      outputIndices[start + 1u] = indexAt(index + 1u);
      outputIndices[start + 2u] = indexAt(index + 2u);
    }
  } else if index <= expansion.count {
    outputIndices[index] = indexAt(index % expansion.count);
  }
}
