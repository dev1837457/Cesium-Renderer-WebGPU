import {
  ComponentDatatype,
  DeveloperError,
  Geometry,
  IndexDatatype,
} from "@cesium/core";
import Buffer from "./Buffer.js";
import BufferUsage from "./BufferUsage.js";

const formatPrefixes = {
  [ComponentDatatype.BYTE]: ["sint8", "snorm8"],
  [ComponentDatatype.UNSIGNED_BYTE]: ["uint8", "unorm8"],
  [ComponentDatatype.SHORT]: ["sint16", "snorm16"],
  [ComponentDatatype.UNSIGNED_SHORT]: ["uint16", "unorm16"],
  [ComponentDatatype.INT]: ["sint32"],
  [ComponentDatatype.UNSIGNED_INT]: ["uint32"],
  [ComponentDatatype.FLOAT]: ["float32"],
};

function updateBufferRange(buffer, array, offset, count) {
  if (
    buffer?.sizeInBytes !== array.byteLength ||
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(count) ||
    offset < 0 ||
    count < 0 ||
    offset + count > array.length
  ) {
    throw new DeveloperError("A valid buffer and upload range are required.");
  }
  if (count === 0) {
    return;
  }
  // A 16-bit index update can begin or end on half of a WebGPU upload word.
  // Include the adjacent element from the caller's complete source array.
  const alignment = Math.max(1, 4 / array.BYTES_PER_ELEMENT);
  const start = Math.floor(offset / alignment) * alignment;
  const end = Math.ceil((offset + count) / alignment) * alignment;
  buffer.copyFromArrayView(
    array.subarray(start, end),
    start * array.BYTES_PER_ELEMENT,
  );
}

function interleaveAttributes(
  descriptors,
  context,
  usage,
  ownedBuffers,
  verticesPerSource = 1,
) {
  const groups = new Map();
  for (const descriptor of descriptors) {
    const divisor = descriptor.instanceDivisor ?? 0;
    let group = groups.get(divisor);
    if (group === undefined) {
      group = [];
      groups.set(divisor, group);
    }
    group.push(descriptor);
  }

  const layouts = new Map();
  for (const group of groups.values()) {
    group.sort(
      (left, right) =>
        right.typedArray.BYTES_PER_ELEMENT - left.typedArray.BYTES_PER_ELEMENT,
    );
    const count = group[0].typedArray.length / group[0].vertexFormatComponents;
    let stride = 0;
    const fields = [];
    for (const descriptor of group) {
      const { typedArray, vertexFormatComponents } = descriptor;
      if (
        !Number.isSafeInteger(count) ||
        typedArray.length / vertexFormatComponents !== count
      ) {
        throw new DeveloperError(
          "Interleaved vertex attributes require matching counts.",
        );
      }
      const width = vertexFormatComponents * typedArray.BYTES_PER_ELEMENT;
      const alignment = Math.min(4, width);
      stride = Math.ceil(stride / alignment) * alignment;
      fields.push({
        descriptor,
        offset: stride,
        width,
        bytes: new Uint8Array(
          typedArray.buffer,
          typedArray.byteOffset,
          typedArray.byteLength,
        ),
      });
      stride += width;
    }
    stride = Math.ceil(stride / 4) * 4;
    const repetitions = group[0].instanceDivisor > 0 ? 1 : verticesPerSource;
    const interleaved = new Uint8Array(count * stride * repetitions);
    for (const { bytes, width, offset } of fields) {
      for (let row = 0; row < count; row++) {
        const value = bytes.subarray(row * width, (row + 1) * width);
        const start = row * stride * repetitions + offset;
        for (let copy = 0; copy < repetitions; copy++) {
          interleaved.set(value, start + copy * stride);
        }
      }
    }

    const vertexBuffer = Buffer.createVertexBuffer({
      context,
      typedArray: interleaved,
      usage,
    });
    ownedBuffers.push(vertexBuffer);
    for (const { descriptor, offset } of fields) {
      layouts.set(descriptor, {
        vertexBuffer,
        offsetInBytes: offset,
        strideInBytes: stride,
      });
    }
  }
  return descriptors.map((descriptor) => ({
    ...descriptor,
    ...layouts.get(descriptor),
  }));
}

function padVertexTriples(values, componentDatatype, normalize) {
  const size = values.length / 3;
  if (!Number.isSafeInteger(size)) {
    throw new DeveloperError(
      "Vertex attribute values must match the component count.",
    );
  }
  let alpha = 1;
  if (normalize) {
    const signed =
      componentDatatype === ComponentDatatype.BYTE ||
      componentDatatype === ComponentDatatype.SHORT;
    const bits = values.BYTES_PER_ELEMENT * 8 - (signed ? 1 : 0);
    alpha = 2 ** bits - 1;
  }

  const padded = ComponentDatatype.createTypedArray(
    componentDatatype,
    size * 4,
  );
  for (let i = 0; i < size; i++) {
    padded[i * 4] = values[i * 3];
    padded[i * 4 + 1] = values[i * 3 + 1];
    padded[i * 4 + 2] = values[i * 3 + 2];
    padded[i * 4 + 3] = alpha;
  }
  return padded;
}

/**
 * Vertex input layouts and the buffers that supply their data.
 * @private
 */
class VertexArray {
  constructor(options) {
    const context = options?.context;
    if (context === undefined) {
      throw new DeveloperError("A WebGPU context is required.");
    }

    this._attributes = [];
    this._attributeSlots = [];
    this._ownedBuffers = [];
    this._layoutsDirty = true;
    this.indexBuffer = options.indexBuffer;
    this.numberOfVertices = options.numberOfVertices;
    const usedIndices = new Set();

    try {
      for (const attribute of options.attributes ?? []) {
        this._addAttribute(attribute, usedIndices, context);
      }
      if (
        options.verticesPerSource > 1 ||
        (options.compactStaticAttributes &&
          this._attributeSlots.length >
            context.device.limits.maxVertexBuffers &&
          this.layouts.length > context.device.limits.maxVertexBuffers)
      ) {
        this._compactStaticAttributes(context, options);
      }
    } catch (error) {
      for (const buffer of this._ownedBuffers) {
        buffer.destroy();
      }
      throw error;
    }
  }

  _compactStaticAttributes(context, options) {
    const descriptors = [];
    const retained = [];
    const sources = new Map();

    for (const slot of this._attributeSlots) {
      const { attribute, buffer, stride } = slot;
      const { instanceDivisor, componentDatatype, vertexFormatComponents } =
        attribute;
      if (stride === 0 || !buffer.hasCpuCopy) {
        if (
          options.verticesPerSource > 1 &&
          stride !== 0 &&
          instanceDivisor === 0
        ) {
          throw new DeveloperError(
            "Point quad expansion requires the source vertex data.",
          );
        }
        retained.push(attribute);
        continue;
      }
      const count =
        instanceDivisor === 0
          ? (options.numberOfVertices ?? this.numberOfVertices)
          : options.instanceCount;
      if (count === undefined) {
        retained.push(attribute);
        continue;
      }
      let source = sources.get(buffer);
      if (source === undefined) {
        source = new Uint8Array(buffer.sizeInBytes);
        buffer.copyCpuData(source);
        sources.set(buffer, source);
      }
      const values = ComponentDatatype.createTypedArray(
        componentDatatype,
        count * vertexFormatComponents,
      );
      const bytes = new Uint8Array(values.buffer);
      const width = vertexFormatComponents * values.BYTES_PER_ELEMENT;
      const offset = attribute.offsetInBytes;
      if (offset + (count - 1) * stride + width > source.length) {
        throw new DeveloperError("Static vertex attribute exceeds its buffer.");
      }
      for (let index = 0; index < count; index++) {
        const begin = offset + index * stride;
        bytes.set(source.subarray(begin, begin + width), index * width);
      }
      descriptors.push({
        ...attribute,
        typedArray: values,
        vertexFormatComponents,
      });
    }

    if (descriptors.length === 0) {
      return;
    }
    const compacted = interleaveAttributes(
      descriptors,
      context,
      BufferUsage.STATIC_DRAW,
      this._ownedBuffers,
      options.verticesPerSource,
    );
    if (options.verticesPerSource > 1) {
      this.numberOfVertices *= options.verticesPerSource;
    }
    this._attributes = [];
    this._attributeSlots = [];
    this._layoutsDirty = true;
    const usedIndices = new Set();
    for (const attribute of [...retained, ...compacted]) {
      this._addAttribute(attribute, usedIndices, context);
    }
    for (const source of sources.keys()) {
      if (source.vertexArrayDestroyable) {
        this._ownedBuffers.push(source);
      }
    }
  }

  _addAttribute(attribute, usedIndices, context) {
    const index = attribute.index ?? this._attributes.length;
    const constant = attribute.value !== undefined;
    const instanceData = attribute.instanceData;
    const hasBuffer =
      attribute.vertexBuffer !== undefined || instanceData !== undefined;
    const components = constant
      ? attribute.value.length
      : attribute.componentsPerAttribute;
    const componentDatatype =
      attribute.componentDatatype ?? ComponentDatatype.FLOAT;
    const offsetInBytes = attribute.offsetInBytes ?? 0;
    const strideInBytes = attribute.strideInBytes ?? 0;
    const instanceDivisor = attribute.instanceDivisor ?? 0;
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      index >= context.device.limits.maxVertexAttributes ||
      usedIndices.has(index)
    ) {
      throw new DeveloperError(
        "Vertex attributes require distinct valid shader locations.",
      );
    }
    usedIndices.add(index);

    if (
      constant === hasBuffer ||
      (instanceData !== undefined &&
        (instanceDivisor !== 1 ||
          attribute.vertexBuffer !== undefined ||
          !(instanceData instanceof Uint8Array))) ||
      ![1, 2, 3, 4].includes(components) ||
      ![0, 1].includes(instanceDivisor) ||
      (constant && instanceDivisor !== 0) ||
      !ComponentDatatype.validate(componentDatatype)
    ) {
      throw new DeveloperError("Invalid vertex attribute.");
    }

    let enabled = attribute.enabled ?? true;
    const normalized = {
      index,
      vertexBuffer: attribute.vertexBuffer,
      instanceData,
      value: constant ? Array.from(attribute.value) : undefined,
      componentsPerAttribute: components,
      componentDatatype,
      offsetInBytes,
      strideInBytes,
      instanceDivisor,
      normalize: attribute.normalize ?? false,
    };
    Object.defineProperty(normalized, "enabled", {
      enumerable: true,
      get: () => enabled,
      set: (value) => {
        enabled = value;
        this._layoutsDirty = true;
      },
    });

    const datatype = constant ? ComponentDatatype.FLOAT : componentDatatype;
    const formatComponents = attribute.vertexFormatComponents ?? components;
    normalized.vertexFormatComponents = formatComponents;
    const width = ComponentDatatype.getSizeInBytes(datatype) * formatComponents;
    const stride = constant ? 0 : strideInBytes || width;
    const prefix =
      formatPrefixes[datatype]?.[
        normalized.normalize && datatype !== ComponentDatatype.FLOAT ? 1 : 0
      ];
    if (
      prefix === undefined ||
      !Number.isInteger(stride) ||
      stride < 0 ||
      stride > context.device.limits.maxVertexBufferArrayStride ||
      stride % 4 !== 0 ||
      !Number.isInteger(offsetInBytes) ||
      offsetInBytes < 0 ||
      offsetInBytes % Math.min(4, width) !== 0 ||
      (ComponentDatatype.getSizeInBytes(datatype) < 4 && formatComponents === 3)
    ) {
      throw new DeveloperError(
        "Vertex attribute requires a WebGPU-compatible buffer layout.",
      );
    }

    let buffer = attribute.vertexBuffer;
    if (instanceData !== undefined) {
      this._context = context;
      buffer = instanceData;
    } else if (constant) {
      buffer = Buffer.createVertexBuffer({
        context,
        typedArray: new Float32Array(normalized.value),
        usage: BufferUsage.STATIC_DRAW,
      });
      this._ownedBuffers.push(buffer);
    }
    const bufferOffset = constant
      ? 0
      : Math.floor(offsetInBytes / stride) * stride;
    const offset = constant ? 0 : offsetInBytes - bufferOffset;
    const stepMode = instanceDivisor === 0 ? "vertex" : "instance";
    const format =
      formatComponents === 1 ? prefix : `${prefix}x${formatComponents}`;
    this._attributes.push(normalized);
    this._attributeSlots.push({
      attribute: normalized,
      buffer,
      bufferOffset,
      stride,
      stepMode,
      format: { shaderLocation: index, offset, format },
    });
    if (!constant && stepMode === "vertex") {
      const count = Math.max(
        0,
        Math.floor((buffer.sizeInBytes - offsetInBytes - width) / stride) + 1,
      );
      this.numberOfVertices = Math.min(this.numberOfVertices ?? count, count);
    }
  }

  _updateLayouts() {
    if (!this._layoutsDirty) {
      return;
    }
    const slots = [];
    for (const {
      attribute,
      buffer,
      bufferOffset,
      stride,
      stepMode,
      format,
    } of this._attributeSlots) {
      if (!attribute.enabled) {
        continue;
      }

      let slot = slots.find(
        (item) =>
          item.buffer === buffer &&
          item.offset === bufferOffset &&
          item.layout.arrayStride === stride &&
          item.layout.stepMode === stepMode,
      );
      if (slot === undefined) {
        slot = {
          buffer,
          offset: bufferOffset,
          streamed: attribute.instanceData !== undefined,
          layout: { arrayStride: stride, stepMode, attributes: [] },
        };
        slots.push(slot);
      }
      slot.layout.attributes.push(format);
    }
    this._slots = slots;
    this._layouts = slots.map((slot) => slot.layout);
    this._layoutsDirty = false;
  }

  get layouts() {
    this._updateLayouts();
    return this._layouts;
  }

  static fromGeometry(options = {}) {
    const {
      context,
      geometry = {},
      attributeLocations = {},
      bufferUsage = BufferUsage.DYNAMIC_DRAW,
    } = options;
    if (context === undefined) {
      throw new DeveloperError("A WebGPU context is required.");
    }
    const attributes = (options.vertexArrayAttributes ?? []).slice();
    const ownedBuffers = [];
    const descriptors = [];
    const filterLocations = Object.keys(attributeLocations).length !== 0;
    try {
      for (const [name, attribute] of Object.entries(
        geometry.attributes ?? {},
      )) {
        if (
          attribute === undefined ||
          (filterLocations && attributeLocations[name] === undefined)
        ) {
          continue;
        }
        const values = attribute.values ?? attribute.typedArray;
        if (values === undefined) {
          throw new DeveloperError(
            "Geometry attributes require per-vertex values.",
          );
        }
        const componentDatatype =
          attribute.componentDatatype === ComponentDatatype.DOUBLE
            ? ComponentDatatype.FLOAT
            : attribute.componentDatatype;
        let typedArray =
          componentDatatype !== attribute.componentDatatype ||
          !ArrayBuffer.isView(values)
            ? ComponentDatatype.createTypedArray(componentDatatype, values)
            : values;
        let vertexFormatComponents = attribute.componentsPerAttribute;
        if (vertexFormatComponents === 3 && typedArray.BYTES_PER_ELEMENT < 4) {
          typedArray = padVertexTriples(
            typedArray,
            componentDatatype,
            attribute.normalize,
          );
          vertexFormatComponents = 4;
        }
        descriptors.push({
          index: attributeLocations[name],
          typedArray,
          componentDatatype,
          vertexFormatComponents,
          componentsPerAttribute: attribute.componentsPerAttribute,
          normalize: attribute.normalize,
          instanceDivisor: options.instanceDivisor ?? attribute.instanceDivisor,
        });
      }

      if (
        options.interleave ||
        descriptors.some(
          ({ typedArray, vertexFormatComponents }) =>
            (typedArray.BYTES_PER_ELEMENT * vertexFormatComponents) % 4 !== 0,
        ) ||
        attributes.length + descriptors.length >
          context.device.limits.maxVertexBuffers
      ) {
        attributes.push(
          ...interleaveAttributes(
            descriptors,
            context,
            bufferUsage,
            ownedBuffers,
          ),
        );
      } else {
        for (const { typedArray, ...descriptor } of descriptors) {
          const vertexBuffer = Buffer.createVertexBuffer({
            context,
            typedArray,
            usage: bufferUsage,
            storage: descriptor.index !== undefined && descriptor.index === options.storageAttribute,
          });
          ownedBuffers.push(vertexBuffer);
          attributes.push({ ...descriptor, vertexBuffer });
        }
      }

      let indexBuffer;
      if (geometry.indices !== undefined) {
        const typedArray =
          geometry.indices instanceof Uint32Array
            ? geometry.indices
            : IndexDatatype.createTypedArray(
                Geometry.computeNumberOfVertices(geometry),
                geometry.indices,
              );
        indexBuffer = Buffer.createIndexBuffer({
          context,
          typedArray,
          usage: bufferUsage,
          indexDatatype: IndexDatatype.fromTypedArray(typedArray),
        });
        ownedBuffers.push(indexBuffer);
      }
      return new VertexArray({ context, attributes, indexBuffer });
    } catch (error) {
      for (const buffer of ownedBuffers) {
        buffer.destroy();
      }
      throw error;
    }
  }

  get numberOfAttributes() {
    return this._attributes.length;
  }

  getAttribute(index) {
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      index >= this._attributes.length
    ) {
      throw new DeveloperError("A valid vertex attribute index is required.");
    }
    return this._attributes[index];
  }

  copyAttributeFromRange(attributeIndex, array, vertexOffset, vertexCount) {
    const attribute = this.getAttribute(attributeIndex);
    const components = attribute.componentsPerAttribute;
    updateBufferRange(
      attribute.vertexBuffer,
      array,
      vertexOffset * components,
      vertexCount * components,
    );
  }

  copyIndexFromRange(array, indexOffset, indexCount) {
    updateBufferRange(this.indexBuffer, array, indexOffset, indexCount);
  }

  bind(pass, bindIndex = true, bindings) {
    this._updateLayouts();
    const slots = this._slots;
    for (let index = 0; index < slots.length; index++) {
      const slot = slots[index];
      let offset = slot.offset;
      let buffer;
      let size;
      if (slot.streamed) {
        const range = this._context.allocateVertexBuffer(slot.buffer);
        buffer = range.buffer;
        offset += range.offset;
        size = range.size - slot.offset;
      } else {
        buffer = slot.buffer._getBuffer();
      }
      if (
        bindings !== undefined &&
        bindings.buffers[index] === buffer &&
        bindings.offsets[index] === offset
      ) {
        continue;
      }
      pass.setVertexBuffer(index, buffer, offset, size);
      if (bindings !== undefined) {
        bindings.buffers[index] = buffer;
        bindings.offsets[index] = offset;
      }
    }
    if (bindIndex && this.indexBuffer !== undefined) {
      pass.setIndexBuffer(
        this.indexBuffer._getBuffer(),
        this.indexBuffer.indexFormat,
      );
    }
  }

  isDestroyed() {
    return this._destroyed === true;
  }

  destroy() {
    if (this._destroyed) {
      throw new DeveloperError("This vertex array was destroyed.");
    }
    this._destroyed = true;
    const buffers = new Set(
      this._attributes.map((attribute) => attribute.vertexBuffer),
    );
    buffers.add(this.indexBuffer);
    for (const buffer of this._ownedBuffers) {
      buffers.add(buffer);
    }
    for (const buffer of buffers) {
      if (buffer?.vertexArrayDestroyable && !buffer.isDestroyed()) {
        buffer.destroy();
      }
    }
  }
}

export default VertexArray;
