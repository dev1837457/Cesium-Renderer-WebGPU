import { Cartesian2 } from "@cesium/core";
import equals from "./equals.js";
import { readWebGPUScenePixels } from "./webgpu.js";

function countRenderedPixels(rgba) {
  let count = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (
      rgba[i] !== 0 ||
      rgba[i + 1] !== 0 ||
      rgba[i + 2] !== 0 ||
      rgba[i + 3] !== 255
    ) {
      count++;
    }
  }
  return count;
}

async function renderAndReadPixels(options) {
  const scene = options.scene ?? options;
  if (options.primeShadowMap !== undefined) {
    if (scene.renderForSpecs !== undefined) {
      scene.renderForSpecs(options.time);
    } else {
      scene.initializeFrame();
      scene.render(options.time);
    }
  }
  return readWebGPUScenePixels(scene, undefined, options.time);
}

async function renderEquals(util, actual, expected, expectEqual) {
  const rgba = await renderAndReadPixels(await actual);
  const equal = equals(util, rgba, expected);
  return {
    pass: expectEqual === equal,
    message: `Expected ${expectEqual ? "" : "not "}to render [${Array.from(expected)}], but rendered [${Array.from(rgba)}].`,
  };
}

async function pickPrimitiveEquals(actual, expected, x, y, width, height) {
  const scene = await actual;
  const result = await scene.pick(new Cartesian2(x, y), width, height);
  return {
    pass:
      expected === undefined
        ? result === undefined
        : result?.primitive === expected,
    message: `Expected to pick ${expected}, but picked ${result}.`,
  };
}

export function createRendererMatchers() {
  return {
    toRender: (util) => ({
      compare: (actual, expected) => renderEquals(util, actual, expected, true),
    }),
    notToRender: (util) => ({
      compare: (actual, expected) =>
        renderEquals(util, actual, expected, false),
    }),
    toRenderAndCall: () => ({
      async compare(actual, verify) {
        await verify(await renderAndReadPixels(await actual));
        return { pass: true };
      },
    }),
    toRenderPixelCountAndCall: () => ({
      async compare(actual, verify) {
        const rgba = await renderAndReadPixels(await actual);
        await verify(countRenderedPixels(rgba));
        return { pass: true };
      },
    }),
    toPickPrimitive: () => ({
      compare: (actual, expected, x, y, width, height) =>
        pickPrimitiveEquals(actual, expected, x, y, width, height),
    }),
    notToPick: () => ({
      compare: (actual, x, y, width, height) =>
        pickPrimitiveEquals(actual, undefined, x, y, width, height),
    }),
    toPickAndCall: () => ({
      async compare(actual, verify, position = Cartesian2.ZERO) {
        const scene = await actual;
        await verify(await scene.pick(position));
        return { pass: true };
      },
    }),
    toDrillPickAndCall: () => ({
      async compare(actual, verify, limit) {
        const scene = await actual;
        await verify(await scene.drillPick(Cartesian2.ZERO, limit));
        return { pass: true };
      },
    }),
  };
}
