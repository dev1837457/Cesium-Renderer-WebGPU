import { Cartesian3, Color, PixelDatatype, PixelFormat } from "@cesium/core";
import {
  Sampler,
  Texture3D,
  TextureMagnificationFilter,
  TextureMinificationFilter,
} from "../../index.js";
import { createWebGPUContext } from "../../../../Specs/createContext.js";
import {
  expectWebGPUPixels,
  readWebGPUPixels,
  withWebGPUValidation,
} from "../../../../Specs/webgpu.js";

describe("Renderer/Texture3D", function () {
  {
    let context;
    let source;
    const size = 2;
    const data = new Uint8Array(size * size * size * 4);
    data.fill(255);
    const sampler = new Sampler({
      minificationFilter: TextureMinificationFilter.LINEAR,
      magnificationFilter: TextureMagnificationFilter.LINEAR,
    });

    let texture;

    async function sampleVolume(x, y, z, mipLevel = 0) {
      const command = context.createViewportQuadCommand(
        `
        @group(0) @binding(0) var volume: texture_3d<f32>;
        @fragment fn main() -> @location(0) vec4f {
          return textureLoad(volume, vec3i(${x}, ${y}, ${z}), ${mipLevel});
        }`,
        {
          textureBindings: ["texture"],
          uniformMap: { texture: () => texture },
        },
      );
      try {
        return await readWebGPUPixels(context, () => command.execute(context));
      } finally {
        command.shaderProgram.destroy();
      }
    }

    beforeAll(async function () {
      context = await createWebGPUContext();
    });

    afterAll(function () {
      if (context) {
        context.destroyForSpecs();
      }
    });

    beforeEach(function () {
      source = {
        arrayBufferView: data,
        width: size,
        height: size,
        depth: size,
      };
    });

    afterEach(function () {
      texture = texture && texture.destroy();
    });

    it("has expected default values for pixel format and datatype", function () {
      texture = new Texture3D({
        context: context,
        source: source,
        sampler: sampler,
      });

      expect(texture.id).toBeDefined();
      expect(texture.pixelFormat).toEqual(PixelFormat.RGBA);
      expect(texture.pixelDatatype).toEqual(PixelDatatype.UNSIGNED_BYTE);
    });

    it("can create a texture from the arrayBuffer", async function () {
      texture = new Texture3D({
        context: context,
        source: source,
        sampler: sampler,
      });

      expect(texture.width).toEqual(size);
      expect(texture.height).toEqual(size);
      expect(texture.depth).toEqual(size);
      expect(texture.sizeInBytes).toEqual(
        size * size * size * PixelFormat.componentsLength(texture.pixelFormat),
      );

      expect(texture.dimensions).toEqual(new Cartesian3(size, size, size));
      expectWebGPUPixels(await sampleVolume(0, 0, 0), [255, 255, 255, 255]);
    });

    function expectTextureByteSize(
      width,
      height,
      depth,
      pixelFormat,
      pixelDatatype,
      expectedSize,
    ) {
      texture = new Texture3D({
        context: context,
        width: width,
        height: height,
        depth: depth,
        pixelFormat: pixelFormat,
        pixelDatatype: pixelDatatype,
      });
      expect(texture.sizeInBytes).toBe(expectedSize);
      texture = texture && texture.destroy();
    }

    it("can get the size in bytes of a texture", function () {
      const volume = 16 * 16 * 16;
      expectTextureByteSize(
        16,
        16,
        16,
        PixelFormat.RED,
        PixelDatatype.UNSIGNED_BYTE,
        volume,
      );
      expectTextureByteSize(
        16,
        16,
        16,
        PixelFormat.RG,
        PixelDatatype.UNSIGNED_BYTE,
        volume * 2,
      );
      expectTextureByteSize(
        16,
        16,
        16,
        PixelFormat.RGBA,
        PixelDatatype.UNSIGNED_BYTE,
        volume * 4,
      );
      expectTextureByteSize(
        16,
        16,
        16,
        PixelFormat.RGBA,
        PixelDatatype.HALF_FLOAT,
        volume * 8,
      );
    });

    it("can copy into a subregion from a typed array", async function () {
      texture = new Texture3D({
        context: context,
        source: source,
        sampler: Sampler.NEAREST,
      });

      // Copy a navy voxel into the (0, 0, 0) position
      const bytes = new Uint8Array(Color.NAVY.toBytes());
      texture.copyFrom({
        source: {
          width: 1,
          height: 1,
          depth: 1,
          arrayBufferView: bytes,
        },
      });

      expectWebGPUPixels(await sampleVolume(0, 1, 0), Color.NAVY.toBytes());
      expectWebGPUPixels(await sampleVolume(1, 0, 1), Color.WHITE.toBytes());
    });

    it("can sample supplied mip levels", async function () {
      texture = new Texture3D({
        context,
        source: { ...source, mipLevels: [new Uint8Array(Color.RED.toBytes())] },
        sampler: Sampler.NEAREST,
      });
      expectWebGPUPixels(await sampleVolume(0, 0, 0), Color.WHITE.toBytes());
      expectWebGPUPixels(await sampleVolume(0, 0, 0, 1), Color.RED.toBytes());
    });

    it("generates mipmaps by filtering across depth slices", async function () {
      const arrayBufferView = new Uint8Array(data.length);
      for (let index = 0; index < data.length; index += 4) {
        const color = index < data.length / 2 ? Color.RED : Color.BLUE;
        arrayBufferView.set(color.toBytes(), index);
      }
      texture = new Texture3D({
        context,
        source: { ...source, arrayBufferView },
        sampler: Sampler.NEAREST,
      });
      await withWebGPUValidation(context, async () => {
        texture.generateMipmap();
      });
      expectWebGPUPixels(await sampleVolume(0, 0, 0), Color.RED.toBytes());
      expectWebGPUPixels(await sampleVolume(0, 0, 1), Color.BLUE.toBytes());
      expectWebGPUPixels(await sampleVolume(0, 0, 0, 1), [128, 0, 128, 255], 1);
    });

    it("can be destroyed", function () {
      const t = new Texture3D({
        context: context,
        source: source,
        pixelFormat: PixelFormat.RGBA,
      });

      expect(t.isDestroyed()).toEqual(false);
      t.destroy();
      expect(t.isDestroyed()).toEqual(true);
    });

    it("throws when creating a texture without options", function () {
      expect(function () {
        texture = new Texture3D();
      }).toThrowDeveloperError();
    });
  }
});
