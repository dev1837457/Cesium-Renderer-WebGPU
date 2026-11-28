import { Viewer } from "../index.js";

function createViewer(container, options = {}) {
  return new Viewer(container, {
    ...options,
    contextOptions: {
      ...window.webgpuSpecContextOptions,
      ...options.contextOptions,
    },
  });
}
export default createViewer;
