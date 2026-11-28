const pageSize = 256 * 1024;

/**
 * Reuses uniform buffers across frames and uploads each used page in one write.
 * Queue order keeps the next frame's uploads behind earlier submissions.
 *
 * @private
 */
class UniformBufferPool {
  constructor(device) {
    this._device = device;
    this._alignment = device.limits.minUniformBufferOffsetAlignment;
    this._pages = [];
    this._usedPages = 0;
  }

  allocate(data) {
    const size = data.byteLength;
    let page = this._pages[this._usedPages - 1];
    let offset =
      page === undefined
        ? 0
        : Math.ceil(page.used / this._alignment) * this._alignment;
    if (page === undefined || offset + size > page.bytes.byteLength) {
      page = this._pages[this._usedPages];
      if (page === undefined || page.bytes.byteLength < size) {
        page?.buffer.destroy();
        const capacity = Math.max(pageSize, size);
        page = {
          buffer: this._device.createBuffer({
            size: capacity,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
          }),
          bytes: new Uint8Array(capacity),
          used: 0,
        };
        this._pages[this._usedPages] = page;
      }
      this._usedPages++;
      offset = 0;
    }
    page.bytes.set(new Uint8Array(data.buffer, data.byteOffset, size), offset);
    page.used = offset + size;
    return { buffer: page.buffer, offset, size };
  }

  upload() {
    for (let i = 0; i < this._usedPages; i++) {
      const page = this._pages[i];
      this._device.queue.writeBuffer(page.buffer, 0, page.bytes, 0, page.used);
    }
    this._usedPages = 0;
  }

  reset() {
    this._usedPages = 0;
  }

  destroy() {
    for (const { buffer } of this._pages) {
      buffer.destroy();
    }
    this._pages.length = 0;
    this._usedPages = 0;
  }
}

export default UniformBufferPool;
