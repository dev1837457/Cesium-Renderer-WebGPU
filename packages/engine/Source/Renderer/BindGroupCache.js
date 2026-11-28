const maxVariants = 4;

function equalBindings(left, right) {
  if (left.length !== right.length) {
    return false;
  }
  for (let i = 0; i < left.length; i++) {
    const entry = left[i];
    const previous = right[i];
    if (entry.binding !== previous.binding) {
      return false;
    }
    const resource = entry.resource;
    const cached = previous.resource;
    if (
      resource !== cached &&
      (resource.buffer === undefined ||
        resource.buffer !== cached.buffer ||
        resource.offset !== cached.offset ||
        resource.size !== cached.size)
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Reuses bindings across frames when a draw's resources and buffer ranges match.
 * Queued uniform uploads can change values in the same bound range.
 * @private
 */
class BindGroupCache {
  constructor(groupIndex = 0) {
    this._groupIndex = groupIndex;
    this._pipelines = new WeakMap();
  }

  get(device, pipeline, owner, entries) {
    let bindings = this._pipelines.get(pipeline);
    if (bindings === undefined) {
      bindings = {
        layout: pipeline.getBindGroupLayout(this._groupIndex),
        owners: new WeakMap(),
      };
      this._pipelines.set(pipeline, bindings);
    }

    const variants = bindings.owners.get(owner) ?? [];
    for (const previous of variants) {
      if (equalBindings(entries, previous.entries)) {
        return previous.group;
      }
    }
    const group = device.createBindGroup({ layout: bindings.layout, entries });
    // Keep multiple ranges when a draw repeats across frustums or viewports.
    if (variants.length === maxVariants) {
      variants.shift();
    }
    variants.push({ entries, group });
    bindings.owners.set(owner, variants);
    return group;
  }
}

export default BindGroupCache;
