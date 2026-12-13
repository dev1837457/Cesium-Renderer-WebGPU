// Non-indexed line lists, two high/low timestamps per segment. Each workgroup
// produces one ordered index stream and the arguments for drawIndexedIndirect.
// Each lane can hold 64 segment flags, up to 32768 vertices per page.
@group(0) @binding(0) var<uniform> interval: vec4f;
@group(0) @binding(1) var<storage, read> stamps: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> indices: array<u32>;
@group(0) @binding(3) var<storage, read_write> args: array<u32>;
var<workgroup> sums: array<u32, 256>;

fn delta(a: vec2f, b: vec2f) -> f32 {
  return (a.x - b.x) + (a.y - b.y);
}

fn overlaps(t: vec4f) -> bool {
  // Keep boundary segments for exact per-fragment clipping, including reversed
  // segments, zero-duration stems and segments spanning the entire interval.
  let guard = max(1.0, max(abs(t.x), abs(t.z))) * 0.000001;
  return max(delta(t.xy, interval.xy), delta(t.zw, interval.xy)) >= -guard &&
         min(delta(t.xy, interval.zw), delta(t.zw, interval.zw)) <= guard;
}

@compute @workgroup_size(256)
fn compact(@builtin(local_invocation_index) lane: u32) {
  let size = arrayLength(&stamps);
  let span = (size + 255u) / 256u;
  let first = lane * span;
  let last = min(first + span, size);
  var flags = vec2u(0u);
  if (delta(interval.zw, interval.xy) >= 0.0) {
    for (var i = first; i < last; i++) {
      if (overlaps(stamps[i])) {
        let k = i - first;
        flags[k / 32u] |= 1u << (k % 32u);
      }
    }
  }
  let count = countOneBits(flags.x) + countOneBits(flags.y);
  sums[lane] = count;
  workgroupBarrier();
  for (var offset = 1u; offset < 256u; offset *= 2u) {
    var addend = 0u;
    if (lane >= offset) { addend = sums[lane - offset]; }
    workgroupBarrier();
    sums[lane] += addend;
    workgroupBarrier();
  }
  if (lane == 255u) {
    args[0] = sums[lane] * 2u;
    args[1] = 1u;
    args[2] = 0u;
    args[3] = 0u;
    args[4] = 0u;
  }
  var outputIndex = sums[lane] - count;
  for (var halfIndex = 0u; halfIndex < 2u; halfIndex++) {
    var mask = flags[halfIndex];
    while (mask != 0u) {
      let a = (first + halfIndex * 32u + firstTrailingBit(mask)) * 2u;
      // Two consecutive uint16 vertex indices per storage word.
      indices[outputIndex] = a | ((a + 1u) << 16u);
      outputIndex++;
      mask &= mask - 1u;
    }
  }
}
