import {
  Check,
  ComponentDatatype,
  DeveloperError,
  Math as CesiumMath,
  defined,
  destroyObject,
} from "@cesium/core";
import Buffer from "./Buffer.js";
import BufferUsage from "./BufferUsage.js";
import scatterVertices from "./scatterVertices.js";
import VertexArray from "./VertexArray.js";

const maxStreamBytes = 256;
const maxGapBytes = 1024;
const minScatterBytes = 64 * 1024;

/**
 * @private
 */
function VertexArrayFacade(
  context,
  attributes,
  sizeInVertices,
  instanced,
  storage = false,
) {
  //>>includeStart('debug', pragmas.debug);
  Check.defined("context", context);
  if (!attributes || attributes.length === 0) {
    throw new DeveloperError("At least one attribute is required.");
  }
  //>>includeEnd('debug');

  const attrs = VertexArrayFacade._verifyAttributes(attributes);
  sizeInVertices = sizeInVertices ?? 0;
  const precreatedAttributes = [];
  const attributesByUsage = {};

  // Bucket the attributes by usage.
  const length = attrs.length;
  for (let i = 0; i < length; ++i) {
    const attribute = attrs[i];

    // If the attribute already has a vertex buffer, we do not need
    // to manage a vertex buffer or typed array for it.
    if (attribute.vertexBuffer) {
      precreatedAttributes.push(attribute);
      continue;
    }

    (attributesByUsage[attribute.usage] ??= []).push(attribute);
  }

  // A function to sort attributes by the size of their components.  From left to right, a vertex
  // stores floats, shorts, and then bytes.
  function compare(left, right) {
    return (
      ComponentDatatype.getSizeInBytes(right.componentDatatype) -
      ComponentDatatype.getSizeInBytes(left.componentDatatype)
    );
  }

  this._allBuffers = [];

  for (const group of Object.values(attributesByUsage)) {
    group.sort(compare);
    const vertexSizeInBytes = VertexArrayFacade._vertexSizeInBytes(group);
    this._allBuffers.push({
      vertexSizeInBytes,
      vertexBuffer: undefined,
      instanceData: undefined,
      usage: group[0].usage,
      needsCommit: false,
      pendingRanges: [],
      arrayBuffer: undefined,
      arrayViews: VertexArrayFacade._createArrayViews(group, vertexSizeInBytes),
    });
  }

  this._size = 0;
  this._instanced = instanced ?? false;
  this._storage = storage || context.gpuSparseUpdates;

  this._precreated = precreatedAttributes;
  this._context = context;

  this.writers = undefined;
  this.va = undefined;

  this.resize(sizeInVertices);
}
VertexArrayFacade._verifyAttributes = function (attributes) {
  const attrs = [];

  for (let i = 0; i < attributes.length; ++i) {
    const attribute = attributes[i];

    const attr = {
      index: attribute.index ?? i,
      enabled: attribute.enabled ?? true,
      componentsPerAttribute: attribute.componentsPerAttribute,
      componentDatatype: attribute.componentDatatype ?? ComponentDatatype.FLOAT,
      normalize: attribute.normalize ?? false,

      // There will be either a vertexBuffer or an [optional] usage.
      vertexBuffer: attribute.vertexBuffer,
      usage: attribute.usage ?? BufferUsage.STATIC_DRAW,
    };
    attrs.push(attr);

    //>>includeStart('debug', pragmas.debug);
    if (
      attr.componentsPerAttribute !== 1 &&
      attr.componentsPerAttribute !== 2 &&
      attr.componentsPerAttribute !== 3 &&
      attr.componentsPerAttribute !== 4
    ) {
      throw new DeveloperError(
        "attribute.componentsPerAttribute must be in the range [1, 4].",
      );
    }

    const datatype = attr.componentDatatype;
    if (!ComponentDatatype.validate(datatype)) {
      throw new DeveloperError(
        "Attribute must have a valid componentDatatype or not specify it.",
      );
    }

    if (!BufferUsage.validate(attr.usage)) {
      throw new DeveloperError(
        "Attribute must have a valid usage or not specify it.",
      );
    }
    //>>includeEnd('debug');
  }

  // Verify all attribute names are unique.
  const uniqueIndices = new Array(attrs.length);
  for (let j = 0; j < attrs.length; ++j) {
    const currentAttr = attrs[j];
    const index = currentAttr.index;
    //>>includeStart('debug', pragmas.debug);
    if (uniqueIndices[index]) {
      throw new DeveloperError(
        `Index ${index} is used by more than one attribute.`,
      );
    }
    //>>includeEnd('debug');
    uniqueIndices[index] = true;
  }

  return attrs;
};

VertexArrayFacade._vertexSizeInBytes = function (attributes) {
  let sizeInBytes = 0;

  const length = attributes.length;
  for (let i = 0; i < length; ++i) {
    const attribute = attributes[i];
    sizeInBytes +=
      attribute.componentsPerAttribute *
      ComponentDatatype.getSizeInBytes(attribute.componentDatatype);
  }

  // WebGPU vertex strides and queue.writeBuffer offsets are multiples of four.
  return Math.ceil(sizeInBytes / 4) * 4;
};

VertexArrayFacade._createArrayViews = function (attributes, vertexSizeInBytes) {
  const views = [];
  let offsetInBytes = 0;

  const length = attributes.length;
  for (let i = 0; i < length; ++i) {
    const attribute = attributes[i];
    const componentDatatype = attribute.componentDatatype;

    views.push({
      index: attribute.index,
      enabled: attribute.enabled,
      componentsPerAttribute: attribute.componentsPerAttribute,
      componentDatatype: componentDatatype,
      normalize: attribute.normalize,

      offsetInBytes: offsetInBytes,
      vertexSizeInComponentType:
        vertexSizeInBytes / ComponentDatatype.getSizeInBytes(componentDatatype),

      view: undefined,
    });

    offsetInBytes +=
      attribute.componentsPerAttribute *
      ComponentDatatype.getSizeInBytes(componentDatatype);
  }

  return views;
};

/**
 * Invalidates writers.  Can't render again until commit is called.
 */
VertexArrayFacade.prototype.resize = function (sizeInVertices) {
  this._size = sizeInVertices;

  const allBuffers = this._allBuffers;
  this.writers = [];

  for (let i = 0, len = allBuffers.length; i < len; ++i) {
    const buffer = allBuffers[i];

    VertexArrayFacade._resize(buffer, this._size);

    // A small, frequently changing instance stream costs less to pack with
    // other visible draws than to upload with its own queue write. Larger
    // streams retain their GPU buffers for sparse sub-commits.
    const stream =
      this._instanced &&
      buffer.usage === BufferUsage.STREAM_DRAW &&
      buffer.arrayBuffer.byteLength <= maxStreamBytes;
    buffer.instanceData = stream
      ? new Uint8Array(buffer.arrayBuffer)
      : undefined;
    if (stream && defined(buffer.vertexBuffer)) {
      buffer.vertexBuffer = buffer.vertexBuffer.destroy();
    }

    VertexArrayFacade._appendWriters(this.writers, buffer);
  }

  // VAs are recreated next time commit is called.
  destroyVA(this);
};

VertexArrayFacade._resize = function (buffer, size) {
  if (buffer.vertexSizeInBytes > 0) {
    // Create larger array buffer
    const arrayBuffer = new ArrayBuffer(size * buffer.vertexSizeInBytes);

    // A resize supersedes outstanding sub-commits. Preserve the shared prefix
    // and ensure commit allocates a larger GPU buffer even without new writes.
    buffer.pendingRanges.length = 0;
    if (defined(buffer.arrayBuffer)) {
      const length = Math.min(
        arrayBuffer.byteLength,
        buffer.arrayBuffer.byteLength,
      );
      new Uint8Array(arrayBuffer).set(
        new Uint8Array(buffer.arrayBuffer, 0, length),
      );
      buffer.needsCommit = size > 0;
    }

    // Create typed views into the new array buffer
    const views = buffer.arrayViews;
    const length = views.length;
    for (let i = 0; i < length; ++i) {
      const view = views[i];
      view.view = ComponentDatatype.createArrayBufferView(
        view.componentDatatype,
        arrayBuffer,
        size === 0 ? 0 : view.offsetInBytes,
      );
    }

    buffer.arrayBuffer = arrayBuffer;
  }
};

const createWriters = [
  // 1 component per attribute
  function (buffer, view, vertexSizeInComponentType) {
    return function (index, attribute) {
      view[index * vertexSizeInComponentType] = attribute;
      buffer.needsCommit = true;
    };
  },

  // 2 component per attribute
  function (buffer, view, vertexSizeInComponentType) {
    return function (index, component0, component1) {
      const i = index * vertexSizeInComponentType;
      view[i] = component0;
      view[i + 1] = component1;
      buffer.needsCommit = true;
    };
  },

  // 3 component per attribute
  function (buffer, view, vertexSizeInComponentType) {
    return function (index, component0, component1, component2) {
      const i = index * vertexSizeInComponentType;
      view[i] = component0;
      view[i + 1] = component1;
      view[i + 2] = component2;
      buffer.needsCommit = true;
    };
  },

  // 4 component per attribute
  function (buffer, view, vertexSizeInComponentType) {
    return function (index, component0, component1, component2, component3) {
      const i = index * vertexSizeInComponentType;
      view[i] = component0;
      view[i + 1] = component1;
      view[i + 2] = component2;
      view[i + 3] = component3;
      buffer.needsCommit = true;
    };
  },
];

VertexArrayFacade._appendWriters = function (writers, buffer) {
  const arrayViews = buffer.arrayViews;
  const length = arrayViews.length;
  for (let i = 0; i < length; ++i) {
    const arrayView = arrayViews[i];
    writers[arrayView.index] = createWriters[
      arrayView.componentsPerAttribute - 1
    ](buffer, arrayView.view, arrayView.vertexSizeInComponentType);
  }
};

VertexArrayFacade.prototype.commit = function (indexBuffer) {
  if (this._size === 0) {
    this.va = [];
    return;
  }
  let recreateVA = false;

  const allBuffers = this._allBuffers;
  for (const buffer of allBuffers) {
    recreateVA = commit(this, buffer) || recreateVA;
  }

  if (recreateVA || !defined(this.va)) {
    destroyVA(this);
    const va = (this.va = []);

    const chunkSize = CesiumMath.SIXTY_FOUR_KILOBYTES - 4; // The 65535 index is reserved for primitive restart. Reserve the last 4 indices so that billboard quads are not broken up.
    const numberOfVertexArrays =
      defined(indexBuffer) && !this._instanced
        ? Math.ceil(this._size / chunkSize)
        : 1;
    for (let k = 0; k < numberOfVertexArrays; ++k) {
      let attributes = [];
      for (const buffer of allBuffers) {
        const offset = k * (buffer.vertexSizeInBytes * chunkSize);
        VertexArrayFacade._appendAttributes(
          attributes,
          buffer,
          offset,
          this._instanced,
        );
      }

      attributes = attributes.concat(this._precreated);

      va.push({
        va: new VertexArray({
          context: this._context,
          attributes: attributes,
          indexBuffer: indexBuffer,
        }),
        indicesCount: 1.5 * Math.min(chunkSize, this._size - k * chunkSize),
        // TODO: not hardcode 1.5, this assumes 6 indices per 4 vertices (as for Billboard quads).
      });
    }
  }
};

function commit(vertexArrayFacade, buffer) {
  buffer.pendingRanges.length = 0;
  if (buffer.needsCommit && buffer.vertexSizeInBytes > 0) {
    buffer.needsCommit = false;
    if (defined(buffer.instanceData)) {
      return false;
    }

    const vertexBuffer = buffer.vertexBuffer;
    const vertexBufferSizeInBytes =
      vertexArrayFacade._size * buffer.vertexSizeInBytes;
    const vertexBufferDefined = defined(vertexBuffer);
    if (
      !vertexBufferDefined ||
      vertexBuffer.sizeInBytes < vertexBufferSizeInBytes
    ) {
      if (vertexBufferDefined) {
        vertexBuffer.destroy();
      }
      buffer.vertexBuffer = Buffer.createVertexBuffer({
        context: vertexArrayFacade._context,
        typedArray: buffer.arrayBuffer,
        storage:
          vertexArrayFacade._storage &&
          vertexBufferSizeInBytes >= minScatterBytes &&
          vertexBufferSizeInBytes <=
            vertexArrayFacade._context.device.limits
              .maxStorageBufferBindingSize,
        usage: buffer.usage,
      });
      buffer.vertexBuffer.vertexArrayDestroyable = false;

      return true; // Created new vertex buffer
    }

    buffer.vertexBuffer.copyFromArrayView(buffer.arrayBuffer);
  }

  return false; // Did not create new vertex buffer
}

VertexArrayFacade._appendAttributes = function (
  attributes,
  buffer,
  vertexBufferOffset,
  instanced,
) {
  const arrayViews = buffer.arrayViews;
  const length = arrayViews.length;
  for (let i = 0; i < length; ++i) {
    const view = arrayViews[i];

    attributes.push({
      index: view.index,
      enabled: view.enabled,
      componentsPerAttribute: view.componentsPerAttribute,
      componentDatatype: view.componentDatatype,
      normalize: view.normalize,
      vertexBuffer: buffer.vertexBuffer,
      instanceData: buffer.instanceData,
      offsetInBytes: vertexBufferOffset + view.offsetInBytes,
      strideInBytes: buffer.vertexSizeInBytes,
      instanceDivisor: instanced ? 1 : 0,
    });
  }
};

VertexArrayFacade.prototype.subCommit = function (
  offsetInVertices,
  lengthInVertices,
) {
  //>>includeStart('debug', pragmas.debug);
  if (
    !Number.isSafeInteger(offsetInVertices) ||
    offsetInVertices < 0 ||
    offsetInVertices >= this._size
  ) {
    throw new DeveloperError(
      "offsetInVertices must be greater than or equal to zero and less than the vertex array size.",
    );
  }
  if (
    !Number.isSafeInteger(lengthInVertices) ||
    lengthInVertices < 0 ||
    offsetInVertices + lengthInVertices > this._size
  ) {
    throw new DeveloperError(
      "lengthInVertices must be a nonnegative integer within the vertex array.",
    );
  }
  //>>includeEnd('debug');

  const allBuffers = this._allBuffers;
  for (let i = 0, len = allBuffers.length; i < len; ++i) {
    subCommit(
      allBuffers[i],
      offsetInVertices,
      lengthInVertices,
      this._context.gpuSparseUpdates,
    );
  }
};

function subCommit(buffer, offsetInVertices, lengthInVertices, scatter) {
  if (
    !buffer.needsCommit ||
    defined(buffer.instanceData) ||
    buffer.vertexSizeInBytes === 0 ||
    lengthInVertices === 0
  ) {
    return;
  }

  const start = buffer.vertexSizeInBytes * offsetInVertices;
  const end = start + buffer.vertexSizeInBytes * lengthInVertices;
  const ranges = buffer.pendingRanges;
  const previous = ranges[ranges.length - 1];
  // Avoid storing every nearby edit on the direct path. Small batches can
  // afford separate writes instead of copying a kilobyte per changed word.
  const gap = scatter
    ? 0
    : Math.min(maxGapBytes, buffer.vertexSizeInBytes * 32);
  if (
    previous !== undefined &&
    start <= previous.end + gap &&
    end >= previous.start - gap
  ) {
    previous.start = Math.min(previous.start, start);
    previous.end = Math.max(previous.end, end);
  } else {
    ranges.push({ start, end });
  }
}

function uploadRange(buffer, start, end) {
  buffer.vertexBuffer.copyFromArrayView(
    new Uint8Array(buffer.arrayBuffer, start, end - start),
    start,
  );
}

function compareRanges(left, right) {
  return left.start - right.start;
}

// Collapse overlaps before computing cost or dispatching parallel writes.
// Estimate only bytes that direct merging would actually transfer.
function tryScatter(context, buffer) {
  const ranges = buffer.pendingRanges;
  if (ranges.length < 128 || buffer.arrayBuffer.byteLength < minScatterBytes) {
    return false;
  }
  let last = ranges[0];
  let used = 1;
  let changed = last.end - last.start;
  let gaps = 0;
  for (let i = 1; i < ranges.length; ++i) {
    const range = ranges[i];
    const gap = range.start - last.end;
    if (gap <= 0) {
      changed += Math.max(0, range.end - last.end);
      last.end = Math.max(last.end, range.end);
    } else {
      if (gap <= maxGapBytes) {
        gaps += gap;
      }
      changed += range.end - range.start;
      last = range;
      ranges[used++] = range;
    }
  }
  ranges.length = used;
  const count = changed / buffer.vertexSizeInBytes;
  const packed = changed + 4 * count + 8;
  // A compute pass needs to pay for itself. Prefer a few direct writes for
  // contiguous data and scatter when most bytes would be unchanged.
  return (
    used >= 128 &&
    gaps >= minScatterBytes &&
    packed * 2 < changed + gaps &&
    scatterVertices(context, buffer, count)
  );
}

VertexArrayFacade.prototype.endSubCommits = function () {
  for (const buffer of this._allBuffers) {
    const ranges = buffer.pendingRanges;
    if (ranges.length === 0) {
      buffer.needsCommit = false;
      continue;
    }
    // Edits can arrive in any order. The single-range path needs no sorting.
    if (ranges.length > 1) {
      ranges.sort(compareRanges);
      if (this._context.gpuSparseUpdates && tryScatter(this._context, buffer)) {
        ranges.length = 0;
        buffer.needsCommit = false;
        continue;
      }
    }
    const gap =
      ranges.length < 64
        ? Math.min(maxGapBytes, buffer.vertexSizeInBytes * 32)
        : maxGapBytes;
    let { start, end } = ranges[0];
    for (let i = 1; i < ranges.length; ++i) {
      const range = ranges[i];
      if (range.start > end + gap) {
        uploadRange(buffer, start, end);
        start = range.start;
      }
      end = Math.max(end, range.end);
    }
    uploadRange(buffer, start, end);
    ranges.length = 0;
    buffer.needsCommit = false;
  }
};

function destroyVA(vertexArrayFacade) {
  const va = vertexArrayFacade.va;
  if (!defined(va)) {
    return;
  }

  const length = va.length;
  for (let i = 0; i < length; ++i) {
    va[i].va.destroy();
  }

  vertexArrayFacade.va = undefined;
}

VertexArrayFacade.prototype.isDestroyed = function () {
  return false;
};

VertexArrayFacade.prototype.destroy = function () {
  const allBuffers = this._allBuffers;
  for (let i = 0, len = allBuffers.length; i < len; ++i) {
    const buffer = allBuffers[i];
    buffer.vertexBuffer = buffer.vertexBuffer && buffer.vertexBuffer.destroy();
  }

  destroyVA(this);

  return destroyObject(this);
};
export default VertexArrayFacade;
