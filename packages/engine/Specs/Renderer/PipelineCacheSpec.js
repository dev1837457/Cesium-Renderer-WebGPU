import { PipelineCache } from "../../index.js";

describe("Renderer/PipelineCache", function () {
  const program = {
    layout: "auto",
    vertexModule: {},
    vertexShaderEntryPoint: "vertex",
  };
  const state = () => ({ sampleCount: 1, targets: [] });
  it("shares pending and completed pipeline compilation", async function () {
    const ready = {};
    const device = {
      createRenderPipelineAsync: jasmine.createSpy().and.resolveTo(ready),
    };
    const cache = new PipelineCache(device);
    const first = cache.getPipeline(program, state, undefined, true);
    expect(cache.getPipeline(program, state, undefined, true)).toBe(first);
    expect(await first).toBe(ready);
    expect(cache.getPipeline(program, state, "draw")).toBe(ready);
    expect(device.createRenderPipelineAsync).toHaveBeenCalledTimes(1);
  });

  it("keeps a synchronous pipeline if a draw beats precompilation", async function () {
    const immediate = {};
    const cache = new PipelineCache({
      createRenderPipelineAsync: async () => ({}),
      createRenderPipeline: () => immediate,
    });
    const pending = cache.getPipeline(program, state, undefined, true);
    expect(cache.getPipeline(program, state)).toBe(immediate);
    expect(await pending).toBe(immediate);
    expect(cache.getPipeline(program, state)).toBe(immediate);
  });

  it("retries a rejected warmup on demand", async function () {
    const cache = new PipelineCache({
      createRenderPipelineAsync: async () => {
        throw new Error("lost");
      },
      createRenderPipeline: () => "retried",
    });
    expect(
      await cache.getPipeline(program, state, undefined, true),
    ).toBeUndefined();
    expect(cache.getPipeline(program, state)).toBe("retried");
  });
});
