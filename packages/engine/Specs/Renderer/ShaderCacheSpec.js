import { ShaderCache } from "../../index.js";
import { createWebGPUContext } from "../../../../Specs/createContext.js";

describe(
  "Renderer/ShaderCache",
  function () {
    let context;
    const vs =
      "@vertex fn main(@location(0) position: vec4f) -> @builtin(position) vec4f { return position; }";
    const fs =
      "@fragment fn main() -> @location(0) vec4f { return vec4f(1.0); }";
    const fs2 =
      "@fragment fn main() -> @location(0) vec4f { return vec4f(0.5); }";
    const fsDerived =
      "@fragment fn main() -> @location(0) vec4f { return vec4f(vec3f(1.0), 0.5); }";
    const fsDerived2 =
      "@fragment fn main() -> @location(0) vec4f { return vec4f(0.5); }";

    beforeAll(async function () {
      context = await createWebGPUContext();
    });

    afterAll(function () {
      context.destroyForSpecs();
    });

    it("reuses a recently released module and evicts older idle modules", function () {
      const cache = new ShaderCache(context);
      const source = "// reusable shader module";
      try {
        const module = cache.acquireShaderModule(source);
        cache.releaseShaderModule(source);
        expect(cache.acquireShaderModule(source)).toBe(module);
        cache.releaseShaderModule(source);

        for (let i = 0; i < 16; i++) {
          const other = `// idle shader module ${i}`;
          cache.acquireShaderModule(other);
          cache.releaseShaderModule(other);
        }
        expect(cache.acquireShaderModule(source)).not.toBe(module);
        cache.releaseShaderModule(source);
      } finally {
        cache.destroy();
      }
    });

    it("adds and removes", function () {
      const cache = new ShaderCache(context);

      const sp = cache.getShaderProgram({
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
      });

      expect(sp._cachedShader.count).toEqual(1);
      expect(cache.numberOfShaders).toEqual(1);

      cache.releaseShaderProgram(sp);
      expect(sp.isDestroyed()).toEqual(false);
      expect(cache.numberOfShaders).toEqual(1);

      cache.destroyReleasedShaderPrograms();
      expect(sp.isDestroyed()).toEqual(true);
      expect(cache.numberOfShaders).toEqual(0);

      cache.destroy();
    });

    it("adds and removes 2", function () {
      const cache = new ShaderCache(context);
      const sp = cache.getShaderProgram({
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
      });
      expect(sp._cachedShader.count).toEqual(1);

      sp.destroy();
      expect(sp.isDestroyed()).toEqual(false);

      cache.destroyReleasedShaderPrograms();
      expect(sp.isDestroyed()).toEqual(true);

      cache.destroy();
    });

    it("has a cache hit", function () {
      const createModule = spyOn(
        context.device,
        "createShaderModule",
      ).and.callThrough();

      const cache = new ShaderCache(context);
      const sp = cache.getShaderProgram({
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
      });
      const sp2 = cache.getShaderProgram({
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
      });

      expect(sp).toBe(sp2);
      expect(sp._cachedShader.count).toEqual(2);
      expect(cache.numberOfShaders).toEqual(1);

      expect(createModule).toHaveBeenCalledTimes(2);

      sp.destroy();
      sp2.destroy();
      cache.destroyReleasedShaderPrograms();

      expect(sp.isDestroyed()).toEqual(true);
      expect(cache.numberOfShaders).toEqual(0);

      cache.destroy();
    });

    it("separates programs with distinct WGSL entry points", function () {
      const source = `${fs}
        @fragment fn other() -> @location(0) vec4f { return vec4f(0.5); }
      `;
      const cache = new ShaderCache(context);
      const shader = { vertexShaderSource: vs, fragmentShaderSource: source };
      const first = cache.getShaderProgram(shader);
      const second = cache.getShaderProgram({
        ...shader,
        fragmentShaderEntryPoint: "other",
      });

      expect(first).not.toBe(second);
      expect(first.fragmentShaderEntryPoint).toBe("main");
      expect(second.fragmentShaderEntryPoint).toBe("other");
      expect(cache.numberOfShaders).toEqual(2);

      cache.destroy();
    });

    it("replaces a shader program", function () {
      const cache = new ShaderCache(context);
      const sp = cache.replaceShaderProgram({
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
      });

      const sp2 = cache.replaceShaderProgram({
        shaderProgram: sp,
        vertexShaderSource: vs,
        fragmentShaderSource: fs2,
      });

      expect(sp._cachedShader.count).toEqual(0);
      expect(sp2._cachedShader.count).toEqual(1);

      cache.destroy();
    });

    it("avoids thrashing", function () {
      const cache = new ShaderCache(context);
      const sp = cache.getShaderProgram({
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
      });
      sp.destroy();
      const sp2 = cache.getShaderProgram({
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
      }); // still cache hit

      cache.destroyReleasedShaderPrograms(); // does not destroy
      expect(sp.isDestroyed()).toEqual(false);
      expect(sp2.isDestroyed()).toEqual(false);

      sp2.destroy();
      cache.destroyReleasedShaderPrograms(); // destroys

      expect(sp.isDestroyed()).toEqual(true);
      expect(sp2.isDestroyed()).toEqual(true);

      cache.destroy();
    });

    it("create derived shader program", function () {
      const cache = new ShaderCache(context);
      const sp = cache.getShaderProgram({
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
      });

      const keyword = "derived";
      let spDerived = cache.getDerivedShaderProgram(sp, keyword);
      expect(spDerived).not.toBeDefined();

      spDerived = cache.createDerivedShaderProgram(sp, keyword, {
        vertexShaderSource: vs,
        fragmentShaderSource: fsDerived,
      });
      expect(spDerived).toBeDefined();
      expect(cache.getDerivedShaderProgram(sp, keyword)).toBe(spDerived);

      cache.destroy();
    });

    it("replaces derived shader program", function () {
      const cache = new ShaderCache(context);
      const sp = cache.getShaderProgram({
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
      });
      const derivedKeywords = sp._cachedShader.derivedKeywords;

      const keyword = "derived";
      const spDerived = cache.replaceDerivedShaderProgram(sp, keyword, {
        vertexShaderSource: vs,
        fragmentShaderSource: fsDerived,
      });

      expect(spDerived).toBeDefined();
      expect(derivedKeywords.length).toBe(1);

      const spDerived2 = cache.replaceDerivedShaderProgram(sp, keyword, {
        vertexShaderSource: vs,
        fragmentShaderSource: fsDerived2,
      });

      expect(spDerived.isDestroyed()).toBe(true);
      expect(spDerived2.isDestroyed()).toBe(false);
      expect(derivedKeywords.length).toBe(1);

      cache.destroy();
    });

    it("destroying a shader program destroys its derived shaders", function () {
      const cache = new ShaderCache(context);
      const sp = cache.getShaderProgram({
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
      });

      const keyword = "derived";
      const spDerived = cache.createDerivedShaderProgram(sp, keyword, {
        vertexShaderSource: vs,
        fragmentShaderSource: fsDerived,
      });
      expect(spDerived).toBeDefined();

      sp.destroy();
      cache.destroyReleasedShaderPrograms();

      expect(sp.isDestroyed()).toEqual(true);
      expect(spDerived.isDestroyed()).toEqual(true);

      cache.destroy();
    });

    it("is destroyed", function () {
      const cache = new ShaderCache(context);
      const sp = cache.getShaderProgram({
        vertexShaderSource: vs,
        fragmentShaderSource: fs,
      });

      cache.destroy();

      expect(sp.isDestroyed()).toEqual(true);
      expect(cache.isDestroyed()).toEqual(true);
    });

    it("is not destroyed", function () {
      const cache = new ShaderCache(context);
      expect(cache.isDestroyed()).toEqual(false);
    });
  },
  "WebGL",
);
