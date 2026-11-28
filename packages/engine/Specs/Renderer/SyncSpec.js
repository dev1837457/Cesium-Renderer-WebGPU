import { RuntimeError, WebGLConstants } from "@cesium/core";
import { Sync } from "../../index.js";
import { createWebGPUContext } from "../../../../Specs/createContext.js";

describe(
  "Renderer/Sync",
  function () {
    let context;
    let sync;

    beforeAll(async function () {
      context = await createWebGPUContext();
    });

    afterAll(function () {
      context.destroyForSpecs();
    });

    afterEach(function () {
      sync = sync && sync.destroy();
    });

    it(`throws when creating a sync with no context`, function () {
      expect(function () {
        sync = Sync.create({});
      }).toThrowDeveloperError();
    });

    it("creates", function () {
      sync = Sync.create({
        context: context,
      });
      expect(sync).toBeDefined();
    });

    it("destroys", function () {
      const sync = Sync.create({
        context: context,
      });
      expect(sync.isDestroyed()).toEqual(false);
      sync.destroy();
      expect(sync.isDestroyed()).toEqual(true);
    });

    it("throws when fails to destroy", function () {
      const sync = Sync.create({
        context: context,
      });
      sync.destroy();

      expect(function () {
        sync.destroy();
      }).toThrowDeveloperError();
    });

    it(`returns status unsignaled after create`, function () {
      sync = Sync.create({
        context: context,
      });
      const status = sync.getStatus();
      expect(status).toEqual(WebGLConstants.UNSIGNALED);
    });

    it("resolves after submitted GPU work completes", async function () {
      context.beginFrame();
      context.endFrame();
      sync = Sync.create({ context });

      await sync.waitForSignal();
      expect(sync.getStatus()).toEqual(WebGLConstants.SIGNALED);
    });

    it(`waitForSignal to resolve`, async function () {
      let i = 0;
      spyOn(Sync.prototype, "getStatus").and.callFake(function () {
        if (i++ < 3) {
          return WebGLConstants.UNSIGNALED;
        }
        return WebGLConstants.SIGNALED;
      });
      sync = Sync.create({
        context: context,
      });
      await expectAsync(
        sync.waitForSignal(function (next) {
          queueMicrotask(next);
        }),
      ).toBeResolved();
    });

    it(`waitForSignal throws on timeout`, async function () {
      spyOn(Sync.prototype, "getStatus").and.callFake(function () {
        return WebGLConstants.UNSIGNALED; // simulate never being signaled
      });
      sync = Sync.create({
        context: context,
      });
      await expectAsync(
        sync.waitForSignal(function (next) {
          queueMicrotask(next);
        }),
      ).toBeRejectedWithError(RuntimeError, "Wait for signal timeout");
    });

    it(`waitForSignal throws on custom timeout`, async function () {
      let i = 0;
      spyOn(Sync.prototype, "getStatus").and.callFake(function () {
        if (i++ < 6) {
          return WebGLConstants.UNSIGNALED;
        }
        return WebGLConstants.SIGNALED;
      });
      sync = Sync.create({
        context: context,
      });
      await expectAsync(
        sync.waitForSignal(function (next) {
          queueMicrotask(next);
        }, 5),
      ).toBeRejectedWithError(RuntimeError, "Wait for signal timeout");
    });
  },
  "WebGL",
);
