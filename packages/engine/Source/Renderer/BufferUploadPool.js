import { DeveloperError } from "@cesium/core";

const pageSize = 256 * 1024;

/**
 * Reuses GPU buffers across frames and uploads each used page in one write.
 * Queue order keeps the next frame's uploads behind earlier submissions.
 *
 * @private
 */
class BufferUploadPool {
  constructor(device, usage, alignment) {
    this._device = device;
    this._alignment = alignment;
    this._usage = usage | GPUBufferUsage.COPY_DST;
    this._pages = [];
    this._usedPages = 0;
  }

  allocate(data) {
    const byteLength = data?.byteLength;
    if (
      (!ArrayBuffer.isView(data) && !(data instanceof ArrayBuffer)) ||
      byteLength === 0
    ) {
      throw new DeveloperError(
        "Upload data requires a nonempty buffer or view.",
      );
    }
    const size = Math.ceil(byteLength / 4) * 4;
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
        const bytes = new Uint8Array(capacity);
        page = {
          buffer: this._device.createBuffer({
            size: capacity,
            usage: this._usage,
          }),
          bytes,
          float32: new Float32Array(bytes.buffer),
          used: 0,
        };
        this._pages[this._usedPages] = page;
      }
      this._usedPages++;
      offset = 0;
    }
    if (data instanceof Float32Array && offset % 4 === 0) {
      // Same-type copies preserve the full bit pattern of each uniform.
      page.float32.set(data, offset / 4);
    } else {
      const bytes =
        data instanceof Uint8Array
          ? data
          : ArrayBuffer.isView(data)
            ? new Uint8Array(data.buffer, data.byteOffset, byteLength)
            : new Uint8Array(data);
      page.bytes.set(bytes, offset);
      if (size !== byteLength) {
        page.bytes.fill(0, offset + byteLength, offset + size);
      }
    }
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

export default BufferUploadPool;
