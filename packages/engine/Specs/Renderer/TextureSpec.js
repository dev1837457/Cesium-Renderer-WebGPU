import {
  Cartesian2,
  Color,
  DeveloperError,
  PixelDatatype,
  PixelFormat,
} from "@cesium/core";
import {
  ImageryLayer,
  SingleTileImageryProvider,
  loadKTX2,
  Resource,
  ClearCommand,
  ContextLimits,
  Sampler,
  Texture,
  TextureMagnificationFilter,
  TextureMinificationFilter,
  TextureWrap,
} from "../../index.js";
import { createWebGPUContext } from "../../../../Specs/createContext.js";
import {
  expectWebGPUPixels,
  readWebGPUPixels,
  withWebGPUValidation,
} from "../../../../Specs/webgpu.js";

describe(
  "Renderer/Texture",
  function () {
    describe("with WebGPU context", function () {
      let context;

      beforeAll(async function () {
        context = await createWebGPUContext();
      });

      afterAll(function () {
        context?.destroyForSpecs();
      });

      async function getTexturePixels(gpuContext, image, mip) {
        const levels = Array.isArray(image) ? image : [image];
        const first = levels[0];
        const texture = new Texture({
          context: gpuContext,
          width: first.width,
          height: first.height,
          pixelFormat: first.internalFormat,
          pixelDatatype: first.pixelDatatype,
          mipLevelCount: levels.length,
          source: {
            arrayBufferView: first.bufferView,
            mipLevels: levels.slice(1).map((level) => level.bufferView),
          },
        });
        try {
          return await sampleTexture(gpuContext, texture, mip);
        } finally {
          texture.destroy();
        }
      }

      async function sampleTexture(gpuContext, texture, mip = 0, afterDraw) {
        const command = gpuContext.createViewportQuadCommand(
          `
          @group(0) @binding(0) var image: texture_2d<f32>;
          @fragment fn main() -> @location(0) vec4f {
            return textureLoad(image, vec2i(0), ${mip});
          }`,
          {
            textureBindings: ["image"],
            uniformMap: { image: () => texture },
          },
        );
        try {
          return await readWebGPUPixels(gpuContext, () => {
            command.execute(gpuContext);
            afterDraw?.();
          });
        } finally {
          command.shaderProgram.destroy();
        }
      }

      it("loads GPU imagery with a header and a padded row, and can reload the tile", async function () {
        const { device } = context;
        const buffer = device.createBuffer({
          size: 16 + 256 + 8,
          usage: GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
        });
        device.queue.writeBuffer(buffer, 16, new Uint8Array([250, 10, 0, 255, 10, 0, 0, 255]));
        device.queue.writeBuffer(buffer, 272, new Uint8Array([0, 10, 250, 255, 10, 0, 255, 255]));
        const options = { buffer, device, width: 2, height: 2, offset: 16, bytesPerRow: 256 };
        const provider = SingleTileImageryProvider.fromGpuBuffer(options);
        const layer = new ImageryLayer(provider);
        try {
          expect(provider.tileWidth).toBe(2);
          expect(provider.url).toBe("");
          expect(() => SingleTileImageryProvider.fromGpuBuffer({...options, offset:20})).toThrowDeveloperError();
          expect(() => SingleTileImageryProvider.fromGpuBuffer({...options, bytesPerRow:8})).toThrowDeveloperError();
          for (let i = 0; i < 2; ++i) {
            const image = await provider.requestImage(0,0,0);
            const texture = layer._createTextureWebGL(context, {image});
            try {
              expect(texture.mipLevelCount).toBe(2);
              expectWebGPUPixels(await sampleTexture(context, texture), [250,10,0,255]);
            } finally {
              texture.destroy();
            }
          }
        } finally {
          layer.destroy();
          buffer.destroy();
        }
      });

      it("can release a texture after encoding a draw that samples it", async function () {
        const texture = new Texture({
          context,
          width: 1,
          height: 1,
          source: { arrayBufferView: new Uint8Array([255, 0, 0, 255]) },
        });
        try {
          const pixels = await sampleTexture(context, texture, 0, () => {
            texture.destroy();
            expect(texture.isDestroyed()).toBe(true);
          });
          expectWebGPUPixels(pixels, [255, 0, 0, 255]);
        } finally {
          if (!texture.isDestroyed()) {
            texture.destroy();
          }
        }
      });

      it("can create a texture from the framebuffer", async function () {
        let texture;
        try {
          const canvasPixels = await readWebGPUPixels(context, () => {
            new ClearCommand({ color: Color.RED }).execute(context);
            texture = Texture.fromFramebuffer({ context });
            new ClearCommand({ color: Color.WHITE }).execute(context);
          });
          expect(texture.width).toBe(context.drawingBufferWidth);
          expect(texture.height).toBe(context.drawingBufferHeight);
          expectWebGPUPixels(canvasPixels, [255, 255, 255, 255]);
          expectWebGPUPixels(
            await sampleTexture(context, texture),
            [255, 0, 0, 255],
          );
        } finally {
          texture?.destroy();
        }
      });

      it("can copy from the framebuffer", async function () {
        const blueImage = await Resource.fetchImage("./Data/Images/Blue.png");
        const texture = new Texture({
          context,
          source: blueImage,
          pixelFormat: PixelFormat.RGB,
        });
        try {
          expectWebGPUPixels(
            await sampleTexture(context, texture),
            [0, 0, 255, 255],
          );
          const canvasPixels = await readWebGPUPixels(context, () => {
            new ClearCommand({ color: Color.RED }).execute(context);
            texture.copyFromFramebuffer();
            new ClearCommand({ color: Color.WHITE }).execute(context);
          });
          expectWebGPUPixels(canvasPixels, [255, 255, 255, 255]);
          expectWebGPUPixels(
            await sampleTexture(context, texture),
            [255, 0, 0, 255],
          );
        } finally {
          texture.destroy();
        }
      });

      it("can generate mipmaps", async function () {
        const source = await Resource.fetchImage("./Data/Images/Red16x16.png");
        const texture = new Texture({ context, source });
        try {
          expect(texture.sizeInBytes).toBe(16 * 16 * 4);
          texture.generateMipmap();
          expect(texture.sizeInBytes).toBe(
            (16 * 16 + 8 * 8 + 4 * 4 + 2 * 2 + 1) * 4,
          );
          for (let level = 0; level < texture.mipLevelCount; level++) {
            expectWebGPUPixels(
              await sampleTexture(context, texture, level),
              [255, 0, 0, 255],
            );
          }
        } finally {
          texture.destroy();
        }
      });

      it("draws the expected Basis compressed texture color", async function () {
        const image = await loadKTX2("./Data/Images/Green4x4_ETC1S.ktx2");
        const pixels = await getTexturePixels(context, image, 0);
        expectWebGPUPixels(pixels, [2, 255, 2, 255], 4);
      });

      it("draws the expected KTX2 uncompressed texture color", async function () {
        const image = await loadKTX2("./Data/Images/Green4x4.ktx2");
        const pixels = await getTexturePixels(context, image, 0);
        expectWebGPUPixels(pixels, [0, 255, 24, 255], 2);
      });

      it("uploads the supplied KTX2 mip levels", async function () {
        const base = "./Data/Images/";
        const images = await Promise.all([
          loadKTX2(`${base}Green4x4Mipmap.ktx2`),
          loadKTX2(`${base}Green4x4Mipmap_ETC1S.ktx2`),
        ]);
        for (const image of images) {
          const mip = image.length - 1;
          expect(mip).toBeGreaterThan(0);
          const pixels = await getTexturePixels(context, image, mip);
          expect(pixels[1]).toBeGreaterThan(200);
          expect(pixels[3]).toBe(255);
        }
      });

      it("samples a float texture on a device without float32 filtering", async function () {
        const adapter = await navigator.gpu.requestAdapter();
        const device = await adapter.requestDevice();
        const deviceContext = await createWebGPUContext({ device });
        const texture = new Texture({
          context: deviceContext,
          width: 1,
          height: 1,
          pixelDatatype: PixelDatatype.FLOAT,
          source: { arrayBufferView: new Float32Array([0.25, 0.5, 0.75, 1]) },
        });
        const command = deviceContext.createViewportQuadCommand(
          `
            @group(0) @binding(0) var image: texture_2d<f32>;
            @group(0) @binding(1) var imageSampler: sampler;
            @fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
              return textureSample(image, imageSampler, uv);
            }`,
          {
            uniformMap: { image: () => texture },
            textureBindings: [{ texture: "image", sampler: true }],
          },
        );
        try {
          const pixels = await readWebGPUPixels(deviceContext, () =>
            command.execute(deviceContext),
          );
          expectWebGPUPixels(pixels, [64, 128, 191, 255], 1);
        } finally {
          command.shaderProgram.destroy();
          texture.destroy();
          deviceContext.destroyForSpecs();
          device.destroy();
        }
      });

      it("draws a Basis texture on a device without compression", async function () {
        const adapter = await navigator.gpu.requestAdapter();
        const device = await adapter.requestDevice();
        const deviceContext = await createWebGPUContext({ device });
        try {
          const image = await loadKTX2("./Data/Images/Green4x4_ETC1S.ktx2");
          expect(image.internalFormat).toBe(PixelFormat.RGBA);
          const pixels = await getTexturePixels(deviceContext, image, 0);
          expectWebGPUPixels(pixels, [2, 255, 2, 255], 4);
        } finally {
          deviceContext.destroyForSpecs();
          device.destroy();
        }
      });
    });

    describe("texture formats and uploads", function () {
      let context;
      let greenImage;
      let blueImage;
      let blueAlphaImage;
      let blueOverRedImage;
      let blueOverRedFlippedImage;

      let texture;

      function createCompressedTexture() {
        const pixelFormat = [
          [context.s3tc, PixelFormat.RGBA_DXT1],
          [context.etc, PixelFormat.RGB8_ETC2],
          [context.astc, PixelFormat.RGBA_ASTC],
        ].find(([supported]) => supported)?.[1];
        if (pixelFormat === undefined) {
          pending("Requires a WebGPU device with texture compression.");
        }

        const width = 4;
        const height = 4;
        return new Texture({
          context,
          width,
          height,
          pixelFormat,
          source: {
            arrayBufferView: new Uint8Array(
              PixelFormat.compressedTextureSizeInBytes(
                pixelFormat,
                width,
                height,
              ),
            ),
          },
        });
      }

      async function expectSample(
        expected,
        {
          gpuContext = context,
          image = texture,
          x = 0,
          y = 0,
          luminanceAlpha = false,
          mip = 0,
          epsilon = 0,
        } = {},
      ) {
        const uv = `vec2f(${x}, ${1 - y})`;
        const filterable =
          image.pixelDatatype !== PixelDatatype.FLOAT ||
          gpuContext.textureFloatLinear;
        const command = gpuContext.createViewportQuadCommand(
          `
          @group(0) @binding(0) var image: texture_2d<f32>;
          ${filterable ? "@group(0) @binding(1) var imageSampler: sampler;" : ""}
          @fragment fn main() -> @location(0) vec4f {
            ${
              filterable
                ? `let color = textureSampleLevel(image, imageSampler, ${uv}, ${mip}.0);`
                : `let size = vec2i(textureDimensions(image, ${mip}));
                  let texel = clamp(vec2i(${uv} * vec2f(size)), vec2i(0), size - vec2i(1));
                  let color = textureLoad(image, texel, ${mip});`
            }
            return ${luminanceAlpha ? "vec4f(color.ra, 0.0, 1.0)" : "color"};
          }`,
          {
            textureBindings: [{ texture: "image", sampler: filterable }],
            uniformMap: { image: () => image },
          },
        );
        try {
          const pixels = await readWebGPUPixels(gpuContext, () =>
            command.execute(gpuContext),
          );
          expectWebGPUPixels(pixels, expected, epsilon);
        } finally {
          command.shaderProgram.destroy();
        }
      }

      beforeAll(async function () {
        context = await createWebGPUContext();
        const promises = [];
        promises.push(
          Resource.fetchImage("./Data/Images/Green.png").then(function (image) {
            greenImage = image;
          }),
        );
        promises.push(
          Resource.fetchImage("./Data/Images/Blue.png").then(function (image) {
            blueImage = image;
          }),
        );
        promises.push(
          Resource.fetchImage("./Data/Images/BlueAlpha.png").then(
            function (image) {
              blueAlphaImage = image;
            },
          ),
        );
        promises.push(
          Resource.fetchImage("./Data/Images/BlueOverRed.png").then(
            function (image) {
              blueOverRedImage = image;
            },
          ),
        );
        // Load this image as an ImageBitmap
        promises.push(
          Resource.fetchImage({
            url: "./Data/Images/BlueOverRed.png",
            preferImageBitmap: true,
          }).then(function (image) {
            blueOverRedFlippedImage = image;
          }),
        );

        return Promise.all(promises);
      });

      afterAll(function () {
        context.destroyForSpecs();
      });

      let blueImageHeight, blueImageWidth;
      beforeEach(function () {
        blueImageHeight = blueImage.height;
        blueImageWidth = blueImage.width;
      });

      afterEach(function () {
        blueImage.height = blueImageHeight;
        blueImage.width = blueImageWidth;
        texture = texture && texture.destroy();
      });

      it("has expected default values for pixel format and datatype", function () {
        texture = new Texture({
          context: context,
          source: blueImage,
        });

        expect(texture.id).toBeDefined();
        expect(texture.pixelFormat).toEqual(PixelFormat.RGBA);
        expect(texture.pixelDatatype).toEqual(PixelDatatype.UNSIGNED_BYTE);
      });

      it("draws the expected texture color", async function () {
        texture = new Texture({
          context: context,
          source: blueImage,
          pixelFormat: PixelFormat.RGBA,
        });

        await expectSample([0, 0, 255, 255]);
      });

      it("flips an ImageBitmap upload when requested", async function () {
        texture = new Texture({
          context,
          source: blueOverRedFlippedImage,
          flipY: true,
        });
        await expectSample(Color.BLUE.toBytes(), { y: 0.75 });
        texture.destroy();
        texture = new Texture({
          context,
          source: blueOverRedFlippedImage,
          flipY: false,
        });
        await expectSample(Color.RED.toBytes(), { y: 0.75 });
      });

      it("draws the expected floating-point texture color", async function () {
        if (!context.floatingPointTexture) {
          return;
        }

        const color = new Color(0.2, 0.4, 0.6, 1.0);
        const floats = new Float32Array([
          color.red,
          color.green,
          color.blue,
          color.alpha,
        ]);

        texture = new Texture({
          context: context,
          pixelFormat: PixelFormat.RGBA,
          pixelDatatype: PixelDatatype.FLOAT,
          source: {
            width: 1,
            height: 1,
            arrayBufferView: floats,
          },
        });

        expect(texture.sizeInBytes).toEqual(16);

        await expectSample(color.toBytes());
      });

      it("draws the expected floating-point texture color with linear filtering", async function () {
        if (!context.floatingPointTexture) {
          return;
        }

        const color0 = new Color(0.2, 0.4, 0.6, 1.0);
        const color1 = new Color(0.1, 0.3, 0.5, 1.0);
        const floats = new Float32Array([
          color0.red,
          color0.green,
          color0.blue,
          color0.alpha,
          color1.red,
          color1.green,
          color1.blue,
          color1.alpha,
        ]);

        texture = new Texture({
          context: context,
          pixelFormat: PixelFormat.RGBA,
          pixelDatatype: PixelDatatype.FLOAT,
          source: {
            width: 2,
            height: 1,
            arrayBufferView: floats,
          },
          sampler: new Sampler({
            wrapS: TextureWrap.CLAMP_TO_EDGE,
            wrapT: TextureWrap.CLAMP_TO_EDGE,
            minificationFilter: TextureMinificationFilter.LINEAR,
            magnificationFilter: TextureMagnificationFilter.LINEAR,
          }),
        });

        expect(texture.sizeInBytes).toEqual(32);

        if (!context.textureFloatLinear) {
          await expectSample(color1.toBytes(), { x: 0.5, epsilon: 1 });
        } else {
          Color.multiplyByScalar(color0, 1.0 - 0.5, color0);
          Color.multiplyByScalar(color1, 0.5, color1);
          Color.add(color0, color1, color1);
          await expectSample(color1.toBytes(), { x: 0.5, epsilon: 1 });
        }
      });

      it("draws the expected half floating-point texture color", async function () {
        if (!context.halfFloatingPointTexture) {
          return;
        }

        const color = new Color(0.2, 0.4, 0.6, 1.0);
        const floats = new Uint16Array([12902, 13926, 14541, 15360]);

        texture = new Texture({
          context: context,
          pixelFormat: PixelFormat.RGBA,
          pixelDatatype: PixelDatatype.HALF_FLOAT,
          source: {
            width: 1,
            height: 1,
            arrayBufferView: floats,
          },
          flipY: false,
        });

        expect(texture.sizeInBytes).toEqual(8);

        await expectSample(color.toBytes());
      });

      it("draws the expected half floating-point texture color with linear filtering", async function () {
        if (!context.halfFloatingPointTexture) {
          return;
        }

        const color0 = new Color(0.2, 0.4, 0.6, 1.0);
        const color1 = new Color(0.1, 0.3, 0.5, 1.0);
        const floats = new Uint16Array([
          12902, 13926, 14541, 15360, 11878, 13517, 14336, 15360,
        ]);

        texture = new Texture({
          context: context,
          pixelFormat: PixelFormat.RGBA,
          pixelDatatype: PixelDatatype.HALF_FLOAT,
          source: {
            width: 2,
            height: 1,
            arrayBufferView: floats,
          },
          flipY: false,
          sampler: new Sampler({
            minificationFilter: TextureMinificationFilter.LINEAR,
            magnificationFilter: TextureMagnificationFilter.LINEAR,
          }),
        });

        expect(texture.sizeInBytes).toEqual(16);

        if (!context.textureHalfFloatLinear) {
          await expectSample(color1.toBytes(), { x: 0.5, epsilon: 1 });
        } else {
          Color.multiplyByScalar(color0, 1.0 - 0.5, color0);
          Color.multiplyByScalar(color1, 0.5, color1);
          Color.add(color0, color1, color1);
          await expectSample(color1.toBytes(), { x: 0.5, epsilon: 1 });
        }
      });

      it("renders with premultiplied alpha", async function () {
        const alphaContext = await createWebGPUContext({
          alphaMode: "premultiplied",
        });
        const texture = new Texture({
          context: alphaContext,
          source: blueAlphaImage,
          pixelFormat: PixelFormat.RGBA,
          preMultiplyAlpha: true,
        });
        expect(texture.preMultiplyAlpha).toEqual(true);
        await expectSample([0, 0, 127, 127], {
          gpuContext: alphaContext,
          image: texture,
          epsilon: 1,
        });

        texture.destroy();
        alphaContext.destroyForSpecs();
      });

      it("draws textured blue and red points", async function () {
        texture = new Texture({
          context: context,
          source: blueOverRedImage,
          pixelFormat: PixelFormat.RGBA,
        });

        let txCoords;

        // Blue on top
        txCoords = new Cartesian2(0.5, 0.75);
        await expectSample([0, 0, 255, 255], { x: txCoords.x, y: txCoords.y });

        // Red on bottom
        txCoords = new Cartesian2(0.5, 0.25);
        await expectSample([255, 0, 0, 255], { x: txCoords.x, y: txCoords.y });
      });

      it("draws the expected luminance texture color", async function () {
        const color = new Color(0.6, 0.6, 0.6, 1.0);
        const arrayBufferView = new Uint8Array([153]);

        texture = new Texture({
          context: context,
          pixelFormat: PixelFormat.LUMINANCE,
          pixelDatatype: PixelDatatype.UNSIGNED_BYTE,
          source: {
            width: 1,
            height: 1,
            arrayBufferView: arrayBufferView,
          },
          flipY: false,
        });

        await expectSample(color.toBytes());
      });

      it("draws the expected luminance alpha texture color", async function () {
        const color = new Color(0.6, 0.8, 0.0, 1.0);
        const arrayBufferView = new Uint8Array([153, 204]);

        texture = new Texture({
          context: context,
          pixelFormat: PixelFormat.LUMINANCE_ALPHA,
          pixelDatatype: PixelDatatype.UNSIGNED_BYTE,
          source: {
            width: 1,
            height: 1,
            arrayBufferView: arrayBufferView,
          },
          flipY: false,
        });

        await expectSample(color.toBytes(), { luminanceAlpha: true });
      });

      it("can be created from a typed array", async function () {
        const bytes = new Uint8Array([0, 255, 0, 255]);

        texture = new Texture({
          context: context,
          pixelFormat: PixelFormat.RGBA,
          pixelDatatype: PixelDatatype.UNSIGNED_BYTE,
          source: {
            width: 1,
            height: 1,
            arrayBufferView: bytes,
          },
        });

        expect(texture.width).toEqual(1);
        expect(texture.height).toEqual(1);
        expect(texture.sizeInBytes).toEqual(4);

        await expectSample([0, 255, 0, 255]);
      });

      it("can copy from a typed array", async function () {
        texture = new Texture({
          context: context,
          pixelFormat: PixelFormat.RGBA,
          pixelDatatype: PixelDatatype.UNSIGNED_BYTE,
          width: 1,
          height: 1,
        });

        const bytes = new Uint8Array(Color.NAVY.toBytes());
        texture.copyFrom({
          source: {
            width: 1,
            height: 1,
            arrayBufferView: bytes,
          },
        });

        expect(texture.width).toEqual(1);
        expect(texture.height).toEqual(1);
        expect(texture.sizeInBytes).toEqual(4);

        await expectSample(Color.NAVY.toBytes());
      });

      it("can copy from a DOM element", async function () {
        texture = new Texture({
          context: context,
          pixelFormat: PixelFormat.RGB,
          pixelDatatype: PixelDatatype.UNSIGNED_BYTE,
          width: blueImage.width,
          height: blueImage.height,
        });

        texture.copyFrom({
          source: blueImage,
        });

        await expectSample([0, 0, 255, 255], { epsilon: 1 });
      });

      it("can copy from a DOM element when display dimensions are 0", async function () {
        blueImage.height = 0;
        blueImage.width = 0;

        texture = new Texture({
          context: context,
          pixelFormat: PixelFormat.RGB,
          pixelDatatype: PixelDatatype.UNSIGNED_BYTE,
          source: blueImage,
        });

        texture.copyFrom({
          source: blueImage,
        });

        await expectSample([0, 0, 255, 255], { epsilon: 1 });
      });

      it("can replace a subset of a texture", async function () {
        texture = new Texture({
          context: context,
          source: blueOverRedImage,
          pixelFormat: PixelFormat.RGBA,
        });

        let txCoords;

        // Blue on top
        txCoords = new Cartesian2(0.5, 0.75);
        await expectSample([0, 0, 255, 255], { x: txCoords.x, y: txCoords.y });

        // Red on bottom
        txCoords = new Cartesian2(0.5, 0.25);
        await expectSample([255, 0, 0, 255], { x: txCoords.x, y: txCoords.y });

        // After copy...
        texture.copyFrom({
          source: greenImage,
          xOffset: 0,
          yOffset: 1,
        });

        // Now green on top
        txCoords = new Cartesian2(0.5, 0.75);
        await expectSample(Color.LIME.toBytes(), {
          x: txCoords.x,
          y: txCoords.y,
        });

        // Still red on bottom
        txCoords = new Cartesian2(0.5, 0.25);
        await expectSample([255, 0, 0, 255], { x: txCoords.x, y: txCoords.y });
      });

      it("can set a sampler property", function () {
        texture = new Texture({
          context: context,
          source: blueImage,
          pixelFormat: PixelFormat.RGBA,
        });

        const sampler = new Sampler({
          wrapS: TextureWrap.REPEAT,
          wrapT: TextureWrap.MIRRORED_REPEAT,
          minificationFilter: TextureMinificationFilter.NEAREST,
          magnificationFilter: TextureMagnificationFilter.NEAREST,
          maximumAnisotropy: 2.0,
        });
        texture.sampler = sampler;

        const s = texture.sampler;
        expect(s.wrapS).toEqual(sampler.wrapS);
        expect(s.wrapT).toEqual(sampler.wrapT);
        expect(s.minificationFilter).toEqual(sampler.minificationFilter);
        expect(s.magnificationFilter).toEqual(sampler.magnificationFilter);
        expect(s.maximumAnisotropy).toEqual(2.0);
      });

      it("can set sampler at construction", function () {
        texture = new Texture({
          context: context,
          source: blueImage,
          pixelFormat: PixelFormat.RGBA,
          sampler: new Sampler({
            wrapS: TextureWrap.REPEAT,
            wrapT: TextureWrap.MIRRORED_REPEAT,
            minificationFilter: TextureMinificationFilter.NEAREST,
            magnificationFilter: TextureMagnificationFilter.NEAREST,
            maximumAnisotropy: 2.0,
          }),
        });

        const s = texture.sampler;
        expect(s.wrapS).toEqual(TextureWrap.REPEAT);
        expect(s.wrapT).toEqual(TextureWrap.MIRRORED_REPEAT);
        expect(s.minificationFilter).toEqual(TextureMinificationFilter.NEAREST);
        expect(s.magnificationFilter).toEqual(
          TextureMagnificationFilter.NEAREST,
        );
        expect(s.maximumAnisotropy).toEqual(2.0);
      });

      it("can get width and height", function () {
        texture = new Texture({
          context: context,
          source: blueOverRedImage,
          pixelFormat: PixelFormat.RGBA,
        });

        expect(texture.width).toEqual(1);
        expect(texture.height).toEqual(2);
      });

      it("can get whether Y is flipped", function () {
        texture = new Texture({
          context: context,
          source: blueOverRedImage,
          pixelFormat: PixelFormat.RGBA,
          flipY: true,
        });

        expect(texture.flipY).toEqual(true);
      });

      it("can get the dimensions of a texture", function () {
        texture = new Texture({
          context: context,
          width: 64,
          height: 16,
        });

        expect(texture.dimensions).toEqual(new Cartesian2(64, 16));
      });

      function expectTextureByteSize(
        width,
        height,
        pixelFormat,
        pixelDatatype,
        expectedSize,
      ) {
        texture = new Texture({
          context: context,
          width: width,
          height: height,
          pixelFormat: pixelFormat,
          pixelDatatype: pixelDatatype,
          mipLevelCount: 1,
        });
        expect(texture.sizeInBytes).toBe(expectedSize);
        texture = texture && texture.destroy();
      }

      it("can get the size in bytes of a texture", function () {
        // Depth textures
        if (context.depthTexture) {
          expectTextureByteSize(
            16,
            16,
            PixelFormat.DEPTH_COMPONENT,
            PixelDatatype.UNSIGNED_SHORT,
            256 * 2,
          );
          expectTextureByteSize(
            16,
            16,
            PixelFormat.DEPTH_COMPONENT,
            PixelDatatype.UNSIGNED_INT,
            256 * 4,
          );
          expectTextureByteSize(
            16,
            16,
            PixelFormat.DEPTH_STENCIL,
            PixelDatatype.UNSIGNED_INT_24_8,
            256 * 4,
          );
        }

        // Uncompressed formats
        expectTextureByteSize(
          16,
          16,
          PixelFormat.ALPHA,
          PixelDatatype.UNSIGNED_BYTE,
          256 * 4,
        );
        expectTextureByteSize(
          16,
          16,
          PixelFormat.RGB,
          PixelDatatype.UNSIGNED_BYTE,
          256 * 4,
        );
        expectTextureByteSize(
          16,
          16,
          PixelFormat.RGBA,
          PixelDatatype.UNSIGNED_BYTE,
          256 * 4,
        );
        expectTextureByteSize(
          16,
          16,
          PixelFormat.LUMINANCE,
          PixelDatatype.UNSIGNED_BYTE,
          256 * 4,
        );
        expectTextureByteSize(
          16,
          16,
          PixelFormat.LUMINANCE_ALPHA,
          PixelDatatype.UNSIGNED_BYTE,
          256 * 4,
        );
      });

      it("can be destroyed", function () {
        const t = new Texture({
          context: context,
          source: blueImage,
          pixelFormat: PixelFormat.RGBA,
        });

        expect(t.isDestroyed()).toEqual(false);
        t.destroy();
        expect(t.isDestroyed()).toEqual(true);
      });

      it("throws when creating a texture without a options", function () {
        expect(function () {
          texture = new Texture();
        }).toThrowDeveloperError();
      });

      it("throws when creating a texture without a source", function () {
        expect(function () {
          texture = new Texture({
            context: context,
          });
        }).toThrowDeveloperError();
      });

      it("throws when creating a texture with width and no height", function () {
        expect(function () {
          texture = new Texture({
            context: context,
            width: 16,
          });
        }).toThrowDeveloperError();
      });

      it("throws when creating a texture with height and no width", function () {
        expect(function () {
          texture = new Texture({
            context: context,
            height: 16,
          });
        }).toThrowDeveloperError();
      });

      it("throws when creating a texture with zero width", function () {
        expect(function () {
          texture = new Texture({
            context: context,
            width: 0,
            height: 16,
          });
        }).toThrowDeveloperError();
      });

      it("throws when creating a texture with width larger than the maximum texture size", function () {
        expect(function () {
          texture = new Texture({
            context: context,
            width: ContextLimits.maximumTextureSize + 1,
            height: 16,
          });
        }).toThrowDeveloperError();
      });

      it("throws when creating a texture with zero height", function () {
        expect(function () {
          texture = new Texture({
            context: context,
            width: 16,
            height: 0,
          });
        }).toThrowDeveloperError();
      });

      it("throws when creating a texture with height larger than the maximum texture size", function () {
        expect(function () {
          texture = new Texture({
            context: context,
            width: 16,
            height: ContextLimits.maximumTextureSize + 1,
          });
        }).toThrowDeveloperError();
      });

      it("throws when creating a texture with an invalid pixel format", function () {
        expect(function () {
          texture = new Texture({
            context: context,
            source: blueImage,
            pixelFormat: "invalid PixelFormat",
          });
        }).toThrowDeveloperError();
      });

      it("throws when creating a texture with an invalid pixel datatype", function () {
        expect(function () {
          texture = new Texture({
            context: context,
            source: blueImage,
            pixelFormat: PixelFormat.RGBA,
            pixelDatatype: "invalid pixelDatatype",
          });
        }).toThrowDeveloperError();
      });

      it("throws when creating if pixelFormat is DEPTH_COMPONENT and pixelDatatype is not UNSIGNED_SHORT or UNSIGNED_INT", function () {
        expect(function () {
          texture = new Texture({
            context: context,
            pixelFormat: PixelFormat.DEPTH_COMPONENT,
            pixelDatatype: PixelDatatype.UNSIGNED_BYTE,
          });
        }).toThrowDeveloperError();
      });

      it("throws when creating if pixelFormat is DEPTH_STENCIL and pixelDatatype is not UNSIGNED_INT_24_8", function () {
        expect(function () {
          texture = new Texture({
            context: context,
            pixelFormat: PixelFormat.DEPTH_STENCIL,
            pixelDatatype: PixelDatatype.UNSIGNED_BYTE,
          });
        }).toThrowDeveloperError();
      });

      it("throws when creating if pixelFormat is DEPTH_COMPONENT or DEPTH_STENCIL, and source is provided", function () {
        expect(function () {
          texture = new Texture({
            context: context,
            source: blueImage,
            pixelFormat: PixelFormat.DEPTH_COMPONENT,
            pixelDatatype: PixelDatatype.UNSIGNED_SHORT,
          });
        }).toThrowDeveloperError();
      });

      it("throws when creating compressed texture and the array buffer source is undefined", function () {
        expect(function () {
          texture = new Texture({
            context: context,
            width: 4,
            height: 4,
            pixelFormat: PixelFormat.RGBA_DXT3,
          });
        }).toThrowDeveloperError();
      });

      it("throws when creating from the framebuffer with an invalid pixel format", function () {
        expect(function () {
          texture = Texture.fromFramebuffer({
            context: context,
            pixelFormat: "invalid PixelFormat",
          });
        }).toThrowDeveloperError();
      });

      it("throws when creating from the framebuffer if PixelFormat is DEPTH_COMPONENT or DEPTH_STENCIL", function () {
        expect(function () {
          texture = Texture.fromFramebuffer({
            context: context,
            pixelFormat: PixelFormat.DEPTH_COMPONENT,
          });
        }).toThrowDeveloperError();
      });

      it("throws when creating from the framebuffer with a negative framebufferXOffset", function () {
        expect(function () {
          texture = Texture.fromFramebuffer({
            context: context,
            pixelFormat: PixelFormat.RGB,
            framebufferXOffset: -1,
          });
        }).toThrowDeveloperError();
      });

      it("throws when creating from the framebuffer with a negative framebufferYOffset", function () {
        expect(function () {
          texture = Texture.fromFramebuffer({
            context: context,
            pixelFormat: PixelFormat.RGB,
            framebufferXOffset: 0,
            framebufferYOffset: -1,
          });
        }).toThrowDeveloperError();
      });

      it("throws when creating from the framebuffer with a width greater than the canvas clientWidth", function () {
        expect(function () {
          texture = Texture.fromFramebuffer({
            context: context,
            pixelFormat: PixelFormat.RGB,
            framebufferXOffset: 0,
            framebufferYOffset: 0,
            width: context.canvas.clientWidth + 1,
          });
        }).toThrowDeveloperError();
      });

      it("throws when creating from the framebuffer with a height greater than the canvas clientHeight", function () {
        expect(function () {
          texture = Texture.fromFramebuffer({
            context: context,
            pixelFormat: PixelFormat.RGB,
            framebufferXOffset: 0,
            framebufferYOffset: 0,
            width: 1,
            height: context.canvas.clientHeight + 1,
          });
        }).toThrowDeveloperError();
      });

      it("throws when copying to a texture from the framebuffer with a DEPTH_COMPONENT or DEPTH_STENCIL pixel format", function () {
        if (context.depthTexture) {
          texture = new Texture({
            context: context,
            width: 1,
            height: 1,
            pixelFormat: PixelFormat.DEPTH_COMPONENT,
            pixelDatatype: PixelDatatype.UNSIGNED_SHORT,
          });

          expect(function () {
            texture.copyFromFramebuffer();
          }).toThrowDeveloperError();
        }
      });

      it("throws when copying to a texture from the framebuffer with a compressed pixel format", function () {
        texture = createCompressedTexture();
        expect(function () {
          texture.copyFromFramebuffer(0, 0, 0, 0, 1, 1);
        }).toThrowError(
          DeveloperError,
          "Framebuffer copy formats are incompatible.",
        );
      });

      [
        ["floating-point", PixelDatatype.FLOAT],
        ["half floating-point", PixelDatatype.HALF_FLOAT],
      ].forEach(([name, datatype]) => {
        it(`copies the color buffer to a ${name} texture`, async function () {
          texture = new Texture({
            context,
            width: 1,
            height: 1,
            pixelDatatype: datatype,
          });
          await readWebGPUPixels(context, () => {
            new ClearCommand({ color: Color.LIME }).execute(context);
            texture.copyFromFramebuffer();
          });
          await expectSample(Color.LIME.toBytes());
        });
      });

      it("throws when copying from the framebuffer with a negative xOffset", function () {
        texture = new Texture({
          context: context,
          source: blueImage,
        });

        expect(function () {
          texture.copyFromFramebuffer(-1);
        }).toThrowDeveloperError();
      });

      it("throws when copying from the framebuffer with a negative yOffset", function () {
        texture = new Texture({
          context: context,
          source: blueImage,
        });

        expect(function () {
          texture.copyFromFramebuffer(0, -1);
        }).toThrowDeveloperError();
      });

      it("throws when copying from the framebuffer with a negative framebufferXOffset", function () {
        texture = new Texture({
          context: context,
          source: blueImage,
        });

        expect(function () {
          texture.copyFromFramebuffer(0, 0, -1);
        }).toThrowDeveloperError();
      });

      it("throws when copying from the framebuffer with a negative framebufferYOffset", function () {
        texture = new Texture({
          context: context,
          source: blueImage,
        });

        expect(function () {
          texture.copyFromFramebuffer(0, 0, 0, -1);
        }).toThrowDeveloperError();
      });

      it("throws when copying from the framebuffer with a larger width", function () {
        texture = new Texture({
          context: context,
          source: blueImage,
        });

        expect(function () {
          texture.copyFromFramebuffer(0, 0, 0, 0, texture.width + 1);
        }).toThrowDeveloperError();
      });

      it("throws when copying from the framebuffer with a larger height", function () {
        texture = new Texture({
          context: context,
          source: blueImage,
        });

        expect(function () {
          texture.copyFromFramebuffer(0, 0, 0, 0, 0, texture.height + 1);
        }).toThrowDeveloperError();
      });

      it("throws when copying to a texture with a DEPTH_COMPONENT or DEPTH_STENCIL pixel format", function () {
        if (context.depthTexture) {
          texture = new Texture({
            context: context,
            width: 1,
            height: 1,
            pixelFormat: PixelFormat.DEPTH_COMPONENT,
            pixelDatatype: PixelDatatype.UNSIGNED_SHORT,
          });

          expect(function () {
            texture.copyFrom({
              source: {
                arrayBufferView: new Uint16Array([0]),
                width: 1,
                height: 1,
              },
            });
          }).toThrowDeveloperError();
        }
      });

      it("throws when copyFrom is not given any options", function () {
        texture = new Texture({
          context: context,
          source: blueImage,
        });

        expect(function () {
          texture.copyFrom();
        }).toThrowDeveloperError();
      });

      it("throws when copyFrom is not given a source", function () {
        texture = new Texture({
          context: context,
          source: blueImage,
        });

        expect(function () {
          texture.copyFrom({
            xOffset: 0,
            yOffset: 2,
          });
        }).toThrowDeveloperError();
      });

      it("throws when copyFrom is given a negative xOffset", function () {
        texture = new Texture({
          context: context,
          source: blueImage,
        });

        expect(function () {
          texture.copyFrom({
            source: blueImage,
            xOffset: -1,
          });
        }).toThrowDeveloperError();
      });

      it("throws when copyFrom is given a negative yOffset", function () {
        texture = new Texture({
          context: context,
          source: blueImage,
        });

        expect(function () {
          texture.copyFrom({
            source: blueImage,
            xOffset: 0,
            yOffset: -1,
          });
        }).toThrowDeveloperError();
      });

      it("throws when copyFrom is given a source with larger width", function () {
        texture = new Texture({
          context: context,
          source: blueImage,
        });
        const image = new Image();
        image.width = blueImage.width + 1;

        expect(function () {
          texture.copyFrom({
            source: image,
          });
        }).toThrowDeveloperError();
      });

      it("throws when copyFrom is given a source with larger height", function () {
        texture = new Texture({
          context: context,
          source: blueImage,
        });
        const image = new Image();
        image.height = blueImage.height + 1;

        expect(function () {
          texture.copyFrom({
            source: image,
          });
        }).toThrowDeveloperError();
      });

      it("throws when copyFrom is given a source with a compressed pixel format", function () {
        texture = createCompressedTexture();
        expect(function () {
          texture.copyFrom({ source: new ImageData(4, 4) });
        }).toThrowError(
          DeveloperError,
          "Compressed texture uploads must cover a complete mip level.",
        );
      });

      it("throws when generating mipmaps with a DEPTH_COMPONENT or DEPTH_STENCIL pixel format", function () {
        if (context.depthTexture) {
          texture = new Texture({
            context: context,
            width: 1,
            height: 1,
            pixelFormat: PixelFormat.DEPTH_COMPONENT,
            pixelDatatype: PixelDatatype.UNSIGNED_SHORT,
          });

          expect(function () {
            texture.generateMipmap();
          }).toThrowDeveloperError();
        }
      });

      it("throws when generating mipmaps with a compressed pixel format", function () {
        texture = createCompressedTexture();
        expect(function () {
          texture.generateMipmap();
        }).toThrowError(
          DeveloperError,
          "Compressed textures require supplied mip levels.",
        );
      });

      it("generates mipmaps for non-power-of-two dimensions", async function () {
        texture = new Texture({
          context,
          width: 3,
          height: 2,
          mipLevelCount: 2,
          source: { arrayBufferView: new Uint8Array(24).fill(255) },
        });
        await withWebGPUValidation(context, () => texture.generateMipmap());
        await expectSample(Color.WHITE.toBytes(), { mip: 1 });
      });

      it("throws when generating mipmaps with an invalid hint", function () {
        texture = new Texture({
          context: context,
          source: blueImage,
        });

        expect(function () {
          texture.generateMipmap("invalid hint");
        }).toThrowDeveloperError();
      });

      it("throws when destroy is called after destroying", function () {
        const t = new Texture({
          context: context,
          source: blueImage,
          pixelFormat: PixelFormat.RGBA,
        });

        t.destroy();

        expect(function () {
          t.destroy();
        }).toThrowDeveloperError();
      });
    });
  },
  "WebGL",
);
