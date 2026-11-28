import DeveloperError from "./DeveloperError.js";
import WebGLConstants from "./WebGLConstants.js";

/**
 * Decodes a normalized integer into [-1, 1] for signed values or [0, 1]
 * for unsigned values, following GPU vertex attribute and glTF conventions.
 *
 * @param {number} value The normalized integer value.
 * @param {ComponentDatatype} componentDatatype The integer type of the value.
 * @returns {number} The decoded floating-point value.
 */
function dequantizeComponent(value, componentDatatype) {
  switch (componentDatatype) {
    case WebGLConstants.BYTE:
      return Math.max(value / 127.0, -1.0);
    case WebGLConstants.UNSIGNED_BYTE:
      return value / 255.0;
    case WebGLConstants.SHORT:
      return Math.max(value / 32767.0, -1.0);
    case WebGLConstants.UNSIGNED_SHORT:
      return value / 65535.0;
    case WebGLConstants.INT:
      return Math.max(value / 2147483647.0, -1.0);
    case WebGLConstants.UNSIGNED_INT:
      return value / 4294967295.0;
    //>>includeStart('debug', pragmas.debug);
    default:
      throw new DeveloperError(
        "componentDatatype is not a valid integer type for dequantization.",
      );
    //>>includeEnd('debug');
  }
}

export default dequantizeComponent;
