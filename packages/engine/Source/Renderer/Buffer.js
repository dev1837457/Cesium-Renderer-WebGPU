import { DeveloperError, IndexDatatype, createGuid } from "@cesium/core";
import BufferUsage from "./BufferUsage.js";

function alignedSize(size) {
  return Math.ceil(size / 4) * 4;
}

function isBufferData(data) {
  return ArrayBuffer.isView(data) || data instanceof ArrayBuffer;
}

function asBytes(data) {
  return ArrayBuffer.isView(data)
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    : new Uint8Array(data);
}

/**
 * GPU storage for vertex data, indices, uniforms, or copies.
 * @private
 */
class Buffer {
  constructor(options, bindingUsage) {
    const { context, typedArray, sizeInBytes, usage, keepCpuCopy } = options;
    if (context?.device === undefined) {
      throw new DeveloperError(
        "A WebGPU context is required to create a buffer.",
      );
    }
    if (usage !== undefined && !BufferUsage.validate(usage)) {
      throw new DeveloperError("Invalid buffer usage.");
    }
    const size = typedArray?.byteLength ?? sizeInBytes;
    if (
      (typedArray !== undefined &&
        (!isBufferData(typedArray) || sizeInBytes !== undefined)) ||
      !Number.isSafeInteger(size) ||
      size <= 0
    ) {
      throw new DeveloperError(
        "Specify an array buffer, an array view, or a positive buffer size.",
      );
    }

    this._device = context.device;
    this._id = createGuid();
    this.sizeInBytes = size;
    this.usage = usage;
    this._cpuCopy = keepCpuCopy ? new Uint8Array(size) : undefined;
    this.vertexArrayDestroyable = true;
    this._buffer = this._device.createBuffer({
      size: alignedSize(size),
      usage: bindingUsage | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
      mappedAtCreation: typedArray !== undefined,
    });
    if (typedArray !== undefined) {
      const bytes = asBytes(typedArray);
      new Uint8Array(this._buffer.getMappedRange()).set(bytes);
      this._buffer.unmap();
      this._cpuCopy?.set(bytes);
    }
  }

  static createVertexBuffer(options) {
    return new Buffer(
      options,
      GPUBufferUsage.VERTEX | (options.storage ? GPUBufferUsage.STORAGE : 0),
    );
  }

  static createIndexBuffer(options) {
    const { indexDatatype } = options;
    if (
      indexDatatype !== IndexDatatype.UNSIGNED_SHORT &&
      indexDatatype !== IndexDatatype.UNSIGNED_INT
    ) {
      throw new DeveloperError(
        "Index buffers require unsigned 16-bit or 32-bit indices.",
      );
    }

    const bytesPerIndex = IndexDatatype.getSizeInBytes(indexDatatype);
    const size = options.typedArray?.byteLength ?? options.sizeInBytes;
    if (size % bytesPerIndex !== 0) {
      throw new DeveloperError(
        "Index buffer size must be a multiple of its index size.",
      );
    }
    const buffer = new Buffer(
      options,
      GPUBufferUsage.INDEX | GPUBufferUsage.STORAGE,
    );
    buffer.indexDatatype = indexDatatype;
    buffer.bytesPerIndex = bytesPerIndex;
    buffer.numberOfIndices = size / bytesPerIndex;
    buffer.indexFormat = bytesPerIndex === 2 ? "uint16" : "uint32";
    return buffer;
  }

  static createUniformBuffer(options) {
    return new Buffer(options, GPUBufferUsage.UNIFORM);
  }

  static createStorageBuffer(options) {
    return new Buffer(options, GPUBufferUsage.STORAGE);
  }

  _getBuffer() {
    return this._buffer;
  }

  copyFromArrayView(arrayView, offsetInBytes = 0) {
    if (!isBufferData(arrayView)) {
      throw new DeveloperError(
        "A buffer upload requires an array buffer or view.",
      );
    }
    const length = arrayView.byteLength;
    this._checkRange(offsetInBytes, length);
    let data = arrayView;
    if (length % 4 !== 0) {
      if (offsetInBytes + length !== this.sizeInBytes) {
        throw new DeveloperError(
          "Unaligned uploads must end at the logical end of the buffer.",
        );
      }
      const padded = new Uint8Array(alignedSize(length));
      padded.set(asBytes(arrayView));
      data = padded;
    }
    this._device.queue.writeBuffer(this._buffer, offsetInBytes, data);
    this._cpuCopy?.set(asBytes(arrayView), offsetInBytes);
  }

  copyFromBuffer(source, readOffset, writeOffset, size) {
    if (
      source?._device !== this._device ||
      !Number.isSafeInteger(size) ||
      size <= 0
    ) {
      throw new DeveloperError(
        "A buffer copy requires a source and a positive size.",
      );
    }
    if (
      (source.indexFormat === undefined) !==
      (this.indexFormat === undefined)
    ) {
      throw new DeveloperError(
        "An index buffer can only be copied to another index buffer.",
      );
    }
    source._checkRange(readOffset, size);
    this._checkRange(writeOffset, size);
    const logicalSize = size;
    const inPlace = source === this;
    if (inPlace && Math.abs(readOffset - writeOffset) < size) {
      throw new DeveloperError(
        "The source and destination ranges must not overlap.",
      );
    }
    if (size % 4 !== 0) {
      if (
        readOffset + size !== source.sizeInBytes ||
        writeOffset + size !== this.sizeInBytes
      ) {
        throw new DeveloperError(
          "Unaligned copies must end at the logical end of both buffers.",
        );
      }
      size = alignedSize(size);
    }
    const encoder = this._device.createCommandEncoder();
    if (inPlace) {
      const intermediate = this._device.createBuffer({
        size,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
      });
      try {
        encoder.copyBufferToBuffer(
          this._buffer,
          readOffset,
          intermediate,
          0,
          size,
        );
        encoder.copyBufferToBuffer(
          intermediate,
          0,
          this._buffer,
          writeOffset,
          size,
        );
        this._device.queue.submit([encoder.finish()]);
      } finally {
        intermediate.destroy();
      }
    } else {
      encoder.copyBufferToBuffer(
        source._buffer,
        readOffset,
        this._buffer,
        writeOffset,
        size,
      );
      this._device.queue.submit([encoder.finish()]);
    }
    if (source._cpuCopy === undefined) {
      this._cpuCopy = undefined;
    } else {
      this._cpuCopy?.set(
        source._cpuCopy.subarray(readOffset, readOffset + logicalSize),
        writeOffset,
      );
    }
  }

  get hasCpuCopy() {
    return this._cpuCopy !== undefined;
  }

  /**
   * Copies data retained at upload time for synchronous geometry operations.
   * @private
   */
  copyCpuData(destination, sourceByteOffset = 0) {
    if (this._cpuCopy === undefined) {
      throw new DeveloperError("This buffer has no CPU copy.");
    }
    const output = asBytes(destination);
    if (
      !Number.isSafeInteger(sourceByteOffset) ||
      sourceByteOffset < 0 ||
      sourceByteOffset + output.byteLength > this.sizeInBytes
    ) {
      throw new DeveloperError("Buffer read exceeds the source range.");
    }
    output.set(
      this._cpuCopy.subarray(
        sourceByteOffset,
        sourceByteOffset + output.byteLength,
      ),
    );
  }

  async getBufferData(
    destination,
    sourceByteOffset = 0,
    destinationOffset = 0,
    length,
  ) {
    if (!ArrayBuffer.isView(destination)) {
      throw new DeveloperError(
        "Buffer readback requires a destination array view.",
      );
    }
    const elementSize = destination.BYTES_PER_ELEMENT ?? 1;
    const destinationByteOffset = destinationOffset * elementSize;
    const byteLength =
      length === undefined
        ? destination.byteLength - destinationByteOffset
        : length * elementSize;
    if (
      !Number.isSafeInteger(sourceByteOffset) ||
      sourceByteOffset < 0 ||
      !Number.isSafeInteger(byteLength) ||
      byteLength < 0 ||
      sourceByteOffset + byteLength > this.sizeInBytes
    ) {
      throw new DeveloperError("Buffer readback exceeds the source range.");
    }
    const output = new Uint8Array(
      destination.buffer,
      destination.byteOffset,
      destination.byteLength,
    );
    if (
      !Number.isSafeInteger(destinationOffset) ||
      (length !== undefined && !Number.isSafeInteger(length)) ||
      !Number.isSafeInteger(destinationByteOffset) ||
      destinationByteOffset < 0 ||
      destinationByteOffset + byteLength > output.length
    ) {
      throw new DeveloperError(
        "Buffer readback exceeds the destination range.",
      );
    }
    if (byteLength === 0) {
      return;
    }

    const prefix = sourceByteOffset % 4;
    const size = alignedSize(prefix + byteLength);
    const staging = this._device.createBuffer({
      size,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    try {
      const encoder = this._device.createCommandEncoder();
      encoder.copyBufferToBuffer(
        this._buffer,
        sourceByteOffset - prefix,
        staging,
        0,
        size,
      );
      this._device.queue.submit([encoder.finish()]);
      await staging.mapAsync(GPUMapMode.READ);
      output.set(
        new Uint8Array(staging.getMappedRange(), prefix, byteLength),
        destinationByteOffset,
      );
    } finally {
      staging.destroy();
    }
  }

  _checkRange(offset, size) {
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset % 4 !== 0 ||
      !Number.isSafeInteger(size) ||
      size < 0 ||
      offset + size > this.sizeInBytes
    ) {
      throw new DeveloperError(
        "Buffer range must be in bounds with a four-byte aligned offset.",
      );
    }
  }

  isDestroyed() {
    return this._destroyed === true;
  }

  destroy() {
    if (this.isDestroyed()) {
      throw new DeveloperError("This buffer has already been destroyed.");
    }
    this._destroyed = true;
    this._buffer.destroy();
    this._buffer = undefined;
    this._cpuCopy = undefined;
  }
}

export default Buffer;
