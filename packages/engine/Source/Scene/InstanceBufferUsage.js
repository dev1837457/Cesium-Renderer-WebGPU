import BufferUsage from "../Renderer/BufferUsage.js";

/**
 * Tracks which instance attributes should be interleaved in a streaming
 * buffer. Multiple properties can share an attribute, such as size and
 * outline width. A single edit can use the existing buffer's sub-commit
 * path. Promote repeated edits until the next structural rebuild so that
 * alternating edits do not repeatedly re-encode the entire collection.
 *
 * @private
 */
class InstanceBufferUsage {
  constructor(count, aliases) {
    this._aliases = aliases;
    this._edited = new Uint8Array(count);
    this.usage = new Array(count).fill(BufferUsage.STATIC_DRAW);
  }

  reset() {
    this._edited.fill(0);
    this.usage.fill(BufferUsage.STATIC_DRAW);
  }

  update(properties) {
    let rebuild = false;
    for (let i = 0; i < properties.length; ++i) {
      if (properties[i] === 0) {
        continue;
      }
      const index = this._aliases[i] ?? i;
      if (this.usage[index] === BufferUsage.STREAM_DRAW) {
        continue;
      }
      if (this._edited[i]) {
        this.usage[index] = BufferUsage.STREAM_DRAW;
        rebuild = true;
      }
      this._edited[i] = 1;
    }
    return rebuild;
  }
}

export default InstanceBufferUsage;
