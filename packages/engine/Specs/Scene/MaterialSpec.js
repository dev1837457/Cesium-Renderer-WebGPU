import {
  Cartesian3,
  Color,
  DeveloperError,
  Ellipsoid,
  GeometryInstance,
  Rectangle,
  RectangleGeometry,
  defined,
} from "@cesium/core";
import {
  Resource,
  Material,
  MaterialAppearance,
  PolylineCollection,
  FeatureDetection,
  Primitive,
  Texture,
  TextureMagnificationFilter,
  TextureMinificationFilter,
} from "../../index.js";
import { createWebGPUScene } from "../../../../Specs/createScene.js";
import { readWebGPUScenePixels } from "../../../../Specs/webgpu.js";
import pollToPromise from "../../../../Specs/pollToPromise.js";

describe(
  "Scene/Material",
  function () {
    let scene;

    let polygon;
    const backgroundColor = [0, 0, 128, 255];
    let polylines;
    let polyline;

    beforeAll(async function () {
      scene = await createWebGPUScene();
      Color.fromBytes(
        backgroundColor[0],
        backgroundColor[1],
        backgroundColor[2],
        backgroundColor[3],
        scene.backgroundColor,
      );
      scene.primitives.destroyPrimitives = false;
      scene.camera.setView({
        destination: Rectangle.fromDegrees(-10.0, -10.0, 10.0, 10.0),
      });
    });

    afterAll(function () {
      scene?.destroyForSpecs();
    });

    beforeEach(function () {
      const vertexFormat = MaterialAppearance.MaterialSupport.ALL.vertexFormat;

      polygon = new Primitive({
        geometryInstances: new GeometryInstance({
          geometry: new RectangleGeometry({
            vertexFormat: vertexFormat,
            rectangle: Rectangle.fromDegrees(-10.0, -10.0, 10.0, 10.0),
          }),
        }),
        asynchronous: false,
      });

      polygon.appearance = new MaterialAppearance({
        materialSupport: MaterialAppearance.MaterialSupport.ALL,
        translucent: false,
        closed: true,
      });

      polylines = new PolylineCollection();
      polyline = polylines.add({
        positions: Cartesian3.fromDegreesArray(
          [-50.0, 0.0, 50.0, 0.0],
          Ellipsoid.WGS84,
        ),
        width: 5.0,
      });
    });

    afterEach(function () {
      scene.primitives.removeAll();
      polygon = polygon && polygon.destroy();
      polylines = polylines && polylines.destroy();
    });

    function itRenders(initialColor = backgroundColor) {
      it("renders", async function () {
        expect(Array.from(await readWebGPUScenePixels(scene))).toEqual(
          initialColor,
        );

        scene.primitives.removeAll();
        scene.primitives.add(polygon);

        expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual(
          backgroundColor,
        );
      });
    }

    function addMaterial(material) {
      polygon.appearance.material = material;
      scene.primitives.removeAll();
      scene.primitives.add(polygon);
    }

    async function renderMaterial(
      material,
      ignoreBackground = false,
      callback,
    ) {
      if (!ignoreBackground) {
        expect(Array.from(await readWebGPUScenePixels(scene))).toEqual(
          backgroundColor,
        );
      }
      addMaterial(material);
      const rgba = Array.from(await readWebGPUScenePixels(scene));
      expect(rgba).not.toEqual(backgroundColor);
      if (defined(callback)) {
        callback(rgba);
      }
    }

    function verifyMaterial(type) {
      describe(`${type} built-in material`, function () {
        beforeEach(function () {
          const material = new Material({
            strict: true,
            fabric: {
              type: type,
            },
          });
          polygon.appearance.material = material;
        });

        itRenders();
      });
    }

    it("renders a Fabric material with a built-in bump map child", async function () {
      const material = new Material({
        fabric: {
          materials: { heights: { type: Material.BumpMapType } },
          components: {
            diffuse: "vec3f(0.0, 0.75, 0.0)",
            normal: "heights.normal",
            specular: 0.01,
          },
        },
      });
      await renderMaterial(material, false, (rgba) => {
        expect(rgba[1]).toBeGreaterThan(84);
        expect(rgba[1]).toBeGreaterThan(rgba[0] + rgba[2]);
        expect(rgba[3]).toBe(255);
      });
    });

    function verifyPolylineMaterial(type) {
      describe(`${type} built-in material`, function () {
        it("renders", async function () {
          const material = new Material({
            strict: true,
            fabric: {
              type: type,
            },
          });

          polyline.material = material;
          expect(Array.from(await readWebGPUScenePixels(scene))).toEqual(
            backgroundColor,
          );

          scene.primitives.removeAll();
          scene.primitives.add(polylines);

          expect(Array.from(await readWebGPUScenePixels(scene))).not.toEqual(
            backgroundColor,
          );
        });
      });
    }

    verifyMaterial("Color");
    verifyMaterial("Image");
    verifyMaterial("DiffuseMap");
    verifyMaterial("AlphaMap");
    verifyMaterial("SpecularMap");
    verifyMaterial("EmissionMap");
    verifyMaterial("BumpMap");
    verifyMaterial("NormalMap");
    verifyMaterial("Grid");
    verifyMaterial("Stripe");
    verifyMaterial("Checkerboard");
    verifyMaterial("Dot");
    verifyMaterial("Water");
    verifyMaterial("RimLighting");
    verifyMaterial("Fade");

    verifyPolylineMaterial("PolylineArrow");
    verifyPolylineMaterial("PolylineDash");
    verifyPolylineMaterial("PolylineGlow");
    verifyPolylineMaterial("PolylineOutline");

    it("gets the material type", function () {
      const material = new Material({
        strict: true,
        fabric: {
          type: "Color",
        },
      });
      expect(material.type).toEqual("Color");
    });

    it("creates opaque/translucent materials", function () {
      let material = new Material({
        translucent: true,
        strict: true,
        fabric: {
          type: "Color",
        },
      });
      expect(material.isTranslucent()).toEqual(true);

      material = new Material({
        translucent: false,
        strict: true,
        fabric: {
          type: "Color",
        },
      });
      expect(material.isTranslucent()).toEqual(false);
    });

    it("creates a new material type and builds off of it", async function () {
      const material1 = new Material({
        strict: true,
        fabric: {
          type: "New",
          components: {
            diffuse: "vec3f(0.0, 0.0, 0.0)",
          },
        },
      });

      const material2 = new Material({
        strict: true,
        fabric: {
          materials: {
            first: {
              type: "New",
            },
          },
          components: {
            diffuse: "first.diffuse",
          },
        },
      });

      await renderMaterial(material1);
      await renderMaterial(material2, true);
    });

    it("accesses material properties after construction", async function () {
      const material = new Material({
        strict: true,
        fabric: {
          materials: {
            first: {
              type: "DiffuseMap",
            },
          },
          uniforms: {
            value: {
              x: 0.0,
              y: 0.0,
              z: 0.0,
            },
          },
          components: {
            diffuse: "value + first.diffuse",
          },
        },
      });
      material.uniforms.value.x = 1.0;
      material.materials.first.uniforms.repeat.x = 2.0;

      await renderMaterial(material);
    });

    it("creates a material inside a material inside a material", async function () {
      const material = new Material({
        strict: true,
        fabric: {
          materials: {
            first: {
              materials: {
                second: {
                  components: {
                    diffuse: "vec3f(0.0, 0.0, 0.0)",
                  },
                },
              },
              components: {
                diffuse: "second.diffuse",
              },
            },
          },
          components: {
            diffuse: "first.diffuse",
          },
        },
      });
      await renderMaterial(material);
    });

    it("creates a material with an image uniform", async function () {
      const material = new Material({
        strict: true,
        fabric: {
          type: "DiffuseMap",
          uniforms: {
            image: "./Data/Images/Blue.png",
          },
        },
      });
      await renderMaterial(material);
    });

    it("creates a material with an image resource uniform", async function () {
      const material = new Material({
        strict: true,
        fabric: {
          type: "DiffuseMap",
          uniforms: {
            image: new Resource("./Data/Images/Blue.png"),
          },
        },
      });
      await renderMaterial(material);
    });

    it("creates a material with an image canvas uniform", async function () {
      const canvas = document.createElement("canvas");
      const context2D = canvas.getContext("2d");
      context2D.width = 1;
      context2D.height = 1;
      context2D.fillStyle = "rgb(0,0,255)";
      context2D.fillRect(0, 0, 1, 1);

      const material = new Material({
        strict: true,
        fabric: {
          type: "DiffuseMap",
          uniforms: {
            image: canvas,
          },
        },
      });

      await renderMaterial(material);
    });

    it("creates a material with an image offscreen canvas uniform", async function () {
      const canvas = new OffscreenCanvas(1, 1);
      const context2D = canvas.getContext("2d");
      context2D.fillStyle = "rgb(0,0,255)";
      context2D.fillRect(0, 0, 1, 1);

      const material = new Material({
        strict: true,
        fabric: {
          type: "DiffuseMap",
          uniforms: {
            image: canvas,
          },
        },
      });

      await renderMaterial(material);
    });

    it("creates a material with an image bitmap", async function () {
      const canvas = new OffscreenCanvas(1, 1);
      const context2D = canvas.getContext("2d");
      context2D.fillStyle = "rgb(0,0,255)";
      context2D.fillRect(0, 0, 1, 1);

      const material = new Material({
        strict: true,
        fabric: {
          type: "DiffuseMap",
          uniforms: {
            image: canvas.transferToImageBitmap(),
          },
        },
      });

      await renderMaterial(material);
    });

    it("reports dimensions for the default, loaded, and supplied texture", function () {
      const context = scene.context;
      const material = new Material({
        fabric: {
          uniforms: { image: Material.DefaultImageId },
          components: { diffuse: "vec3f(f32(imageDimensions.x))" },
        },
      });
      try {
        material.update(context);
        const { imageDimensions } = material.uniforms;
        expect([imageDimensions.x, imageDimensions.y]).toEqual([1, 1]);

        const canvas = new OffscreenCanvas(3, 2);
        canvas.getContext("2d").fillRect(0, 0, 3, 2);
        material.uniforms.image = canvas;
        material.update(context);
        material.update(context);
        expect([imageDimensions.x, imageDimensions.y]).toEqual([3, 2]);

        material.uniforms.image = new Texture({ context, width: 2, height: 5 });
        material.update(context);
        expect([imageDimensions.x, imageDimensions.y]).toEqual([2, 5]);
      } finally {
        material.destroy();
      }
    });

    it("creates a material with an KTX2 compressed image uniform", async function () {
      let compressedUrl;
      if (FeatureDetection.supportsBasis(scene)) {
        compressedUrl = "./Data/Images/Green4x4.ktx2";
      } else {
        return;
      }

      const material = new Material({
        strict: true,
        fabric: {
          type: "DiffuseMap",
          uniforms: {
            image: compressedUrl,
          },
        },
      });
      await renderMaterial(material);
    });

    it("creates a material with a cube map uniform", async function () {
      const material = new Material({
        strict: true,
        fabric: {
          uniforms: {
            cubeMap: {
              positiveX: "./Data/Images/Blue.png",
              negativeX: "./Data/Images/Blue.png",
              positiveY: "./Data/Images/Blue.png",
              negativeY: "./Data/Images/Blue.png",
              positiveZ: "./Data/Images/Blue.png",
              negativeZ: "./Data/Images/Blue.png",
            },
          },
          source: `
            fn getMaterial(
              materialInput: FabricMaterialInput,
              cubeMap: texture_cube<f32>,
              cubeMapSampler: sampler,
            ) -> FabricMaterialComponents {
              var material = defaultFabricMaterial(materialInput);
              material.diffuse = textureSample(cubeMap, cubeMapSampler, vec3f(1.0)).rgb;
              return material;
            }
          `,
        },
      });
      await renderMaterial(material);
    });

    it("binds a cube texture with multiline WGSL parameter types", async function () {
      const material = new Material({
        strict: true,
        fabric: {
          uniforms: {
            cubeMap: {
              positiveX: "./Data/Images/Blue.png",
              negativeX: "./Data/Images/Blue.png",
              positiveY: "./Data/Images/Blue.png",
              negativeY: "./Data/Images/Blue.png",
              positiveZ: "./Data/Images/Blue.png",
              negativeZ: "./Data/Images/Blue.png",
            },
          },
          source: `
            fn getMaterial(
              materialInput: FabricMaterialInput,
              cubeMap :
                texture_cube < f32 >,
              cubeMapSampler
                : sampler,
            ) -> FabricMaterialComponents {
              var material = defaultFabricMaterial(materialInput);
              material.diffuse = textureSample(cubeMap, cubeMapSampler, vec3f(1.0)).rgb;
              return material;
            }
          `,
        },
      });
      await renderMaterial(material);
    });

    it("creates a material with a boolean uniform", async function () {
      const material = new Material({
        strict: true,
        fabric: {
          uniforms: {
            value: true,
          },
          components: {
            diffuse: "select(0.0, 1.0, value) * vec3f(1.0)",
          },
        },
      });
      await renderMaterial(material);
    });

    it("create a material with a matrix uniform", async function () {
      const material1 = new Material({
        strict: true,
        fabric: {
          uniforms: {
            value: [0.5, 0.5, 0.5, 0.5],
          },
          components: {
            diffuse: "vec3f(value[0][0], value[0][1], value[1][0])",
            alpha: "value[1][1]",
          },
        },
      });
      await renderMaterial(material1);

      const material2 = new Material({
        strict: true,
        fabric: {
          uniforms: {
            value: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5],
          },
          components: {
            diffuse: "vec3f(value[0][0], value[0][1], value[1][0])",
            alpha: "value[2][2]",
          },
        },
      });
      await renderMaterial(material2, true);

      const material3 = new Material({
        strict: true,
        fabric: {
          uniforms: {
            value: [
              0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5,
              0.5, 0.5, 0.5,
            ],
          },
          components: {
            diffuse: "vec3f(value[0][0], value[0][1], value[1][0])",
            alpha: "value[3][3]",
          },
        },
      });
      await renderMaterial(material3, true);
    });

    it("creates a material using unusual uniform and material names", async function () {
      const material = new Material({
        strict: true,
        fabric: {
          uniforms: {
            i: 0.5,
          },
          materials: {
            d: {
              type: "Color",
            },
            diffuse: {
              type: "Color",
            },
          },
          components: {
            diffuse: "(d.diffuse + diffuse.diffuse)*i",
            specular: "i",
          },
        },
      });
      await renderMaterial(material);
    });

    it("create a material using fromType", async function () {
      const material = Material.fromType("Color");
      await renderMaterial(material);
    });

    it("create material using fromType and overide default uniforms", async function () {
      const material1 = Material.fromType("Color", {
        color: new Color(0.0, 1.0, 0.0, 1.0),
      });

      await renderMaterial(material1, false, function (rgba) {
        expect(rgba).toEqual([0, 255, 0, 255]);
      });
    });

    it("create multiple materials from the same type", async function () {
      const material1 = Material.fromType("Color", {
        color: new Color(0.0, 1.0, 0.0, 1.0),
      });

      const material2 = Material.fromType("Color", {
        color: new Color(1.0, 0.0, 0.0, 1.0),
      });

      expect(material1.shaderSource).toEqual(material2.shaderSource);

      await renderMaterial(material2, false, function (rgba) {
        expect(rgba).toEqual([255, 0, 0, 255]);
      });
      await renderMaterial(material1, true, function (rgba) {
        expect(rgba).toEqual([0, 255, 0, 255]);
      });
    });

    it("create material with sub-materials of the same type", async function () {
      const material = new Material({
        fabric: {
          materials: {
            color1: {
              type: "Color",
              uniforms: {
                color: new Color(0.0, 1.0, 0.0, 1.0),
              },
            },
            color2: {
              type: "Color",
              uniforms: {
                color: new Color(0.0, 0.0, 1.0, 1.0),
              },
            },
          },
          components: {
            diffuse: "color1.diffuse + color2.diffuse",
          },
        },
      });

      await renderMaterial(material, false, function (rgba) {
        expect(rgba).toEqual([0, 255, 255, 255]);
      });
    });

    it("creates a material using fromTypeAsync", async function () {
      const material = await Material.fromTypeAsync("Color");
      await renderMaterial(material);
    });

    it("loads a 2D texture image synchronously when awaiting fromTypeAsync", async function () {
      const imageMaterial = await Material.fromTypeAsync("Image", {
        image: "./Data/Images/Blue.png",
      });
      await renderMaterial(imageMaterial, false, function (rgba) {
        expect(rgba).toEqual([0, 0, 255, 255]);
      });
    });

    it("loads cubemap images synchronously when awaiting fromTypeAsync", async function () {
      // First make a material with a cubemap, then use its type to make a second cubemap material asynchronously.
      const material = new Material({
        strict: true,
        fabric: {
          uniforms: {
            cubeMap: {
              positiveX: "./Data/Images/Blue.png",
              negativeX: "./Data/Images/Blue.png",
              positiveY: "./Data/Images/Blue.png",
              negativeY: "./Data/Images/Blue.png",
              positiveZ: "./Data/Images/Blue.png",
              negativeZ: "./Data/Images/Blue.png",
            },
          },
          source: `
            fn getMaterial(
              materialInput: FabricMaterialInput,
              cubeMap: texture_cube<f32>,
              cubeMapSampler: sampler,
            ) -> FabricMaterialComponents {
              var material = defaultFabricMaterial(materialInput);
              material.diffuse = textureSample(cubeMap, cubeMapSampler, vec3f(1.0)).rgb;
              return material;
            }
          `,
        },
      });

      const materialFromTypeAsync = await Material.fromTypeAsync(
        material.type,
        {
          cubeMap: {
            positiveX: "./Data/Images/Green.png",
            negativeX: "./Data/Images/Green.png",
            positiveY: "./Data/Images/Green.png",
            negativeY: "./Data/Images/Green.png",
            positiveZ: "./Data/Images/Green.png",
            negativeZ: "./Data/Images/Green.png",
          },
        },
      );

      await renderMaterial(materialFromTypeAsync);
    });

    it("loads sub-materials synchronously when awaiting fromTypeAsync", async function () {
      // First make a material with submaterials, then use its type to make a second material asynchronously.
      const material = new Material({
        strict: true,
        fabric: {
          materials: {
            greenMaterial: {
              type: "Image",
              uniforms: {
                image: "./Data/Images/Green.png", // Green image
              },
            },
            blueMaterial: {
              type: "Image",
              uniforms: {
                image: "./Data/Images/Blue.png", // Blue image
              },
            },
          },
          components: {
            diffuse:
              "clamp(greenMaterial.diffuse + blueMaterial.diffuse, vec3f(0.0), vec3f(1.0))",
          },
        },
      });

      const materialFromTypeAsync = await Material.fromTypeAsync(material.type);
      await renderMaterial(materialFromTypeAsync, false, function (rgba) {
        expect(rgba).toEqual([0, 255, 255, 255]); // Expect cyan from green + blue
      });
    });

    it("creates material with custom texture filter", async function () {
      const materialLinear = await Material.fromTypeAsync("DiffuseMap", {
        image: "./Data/Images/BlueOverRed.png",
      });
      materialLinear.minificationFilter = TextureMinificationFilter.LINEAR;
      materialLinear.magnificationFilter = TextureMagnificationFilter.LINEAR;

      const materialNearest = await Material.fromTypeAsync("DiffuseMap", {
        image: "./Data/Images/BlueOverRed.png",
      });
      materialNearest.minificationFilter = TextureMinificationFilter.NEAREST;
      materialNearest.magnificationFilter = TextureMagnificationFilter.NEAREST;

      const purple = [127, 0, 127, 255];

      const ignoreBackground = true;
      await renderMaterial(materialLinear, ignoreBackground, function (rgba) {
        expect(rgba).toEqualEpsilon(purple, 1);
      });
      await renderMaterial(materialNearest, ignoreBackground, function (rgba) {
        expect(rgba).not.toEqualEpsilon(purple, 1);
      });
    });

    it("handles when material image is undefined", async function () {
      const material = Material.fromType(Material.ImageType, {
        image: undefined,
        color: Color.RED,
      });
      await renderMaterial(material, false, function (rgba) {
        expect(rgba).toEqual([255, 0, 0, 255]);
      });
    });

    it("handles when material image is set to default image", async function () {
      const material = Material.fromType(Material.ImageType, {
        image: Material.DefaultImageId,
        color: Color.RED,
      });
      await renderMaterial(material, false, function (rgba) {
        expect(rgba).toEqual([255, 0, 0, 255]);
      });
    });

    it("handles when material image is changed from undefined to some image", async function () {
      const material = Material.fromType(Material.ImageType, {
        image: undefined,
        color: Color.WHITE,
      });

      await renderMaterial(material, false, function (rgba) {
        expect(rgba).toEqual([255, 255, 255, 255]);
      });

      material.uniforms.image = "./Data/Images/Green.png";
      return pollToPromise(function () {
        addMaterial(material);
        scene.renderForSpecs();
        return material._textures["image"] !== material._defaultTexture;
      }).then(async function () {
        await renderMaterial(material, true, function (rgba) {
          expect(rgba).toEqual([0, 255, 0, 255]);
        });
      });
    });

    it("handles when material image is changed from default to some image", async function () {
      const material = Material.fromType(Material.ImageType, {
        image: Material.DefaultImageId,
        color: Color.WHITE,
      });

      await renderMaterial(material, false, function (rgba) {
        expect(rgba).toEqual([255, 255, 255, 255]);
      });

      material.uniforms.image = "./Data/Images/Green.png";
      return pollToPromise(function () {
        addMaterial(material);
        scene.renderForSpecs();
        return material._textures["image"] !== material._defaultTexture;
      }).then(async function () {
        await renderMaterial(material, true, function (rgba) {
          expect(rgba).toEqual([0, 255, 0, 255]);
        });
      });
    });

    it("handles when material image is changed from some image to undefined", async function () {
      const material = Material.fromType(Material.ImageType, {
        image: "./Data/Images/Green.png",
        color: Color.WHITE,
      });

      return pollToPromise(function () {
        addMaterial(material);
        scene.renderForSpecs();
        return material._textures["image"] !== material._defaultTexture;
      }).then(async function () {
        await renderMaterial(material, true, function (rgba) {
          expect(rgba).toEqual([0, 255, 0, 255]);
        });
        material.uniforms.image = undefined;
        await renderMaterial(material, true, function (rgba) {
          expect(rgba).toEqual([255, 255, 255, 255]);
        });
      });
    });

    it("handles when material image is changed from some image to default", async function () {
      const material = Material.fromType(Material.ImageType, {
        image: "./Data/Images/Green.png",
        color: Color.WHITE,
      });

      return pollToPromise(function () {
        addMaterial(material);
        scene.renderForSpecs();
        return material._textures["image"] !== material._defaultTexture;
      }).then(async function () {
        await renderMaterial(material, true, function (rgba) {
          expect(rgba).toEqual([0, 255, 0, 255]);
        });
        material.uniforms.image = Material.DefaultImageId;
        await renderMaterial(material, true, function (rgba) {
          expect(rgba).toEqual([255, 255, 255, 255]);
        });
      });
    });

    it("handles when material image is changed from some image to another", async function () {
      const material = Material.fromType(Material.ImageType, {
        image: "./Data/Images/Green.png",
        color: Color.WHITE,
      });
      let greenTextureId;

      return pollToPromise(function () {
        addMaterial(material);
        scene.renderForSpecs();
        return material._textures["image"] !== material._defaultTexture;
      }).then(async function () {
        greenTextureId = material._textures["image"].id;
        await renderMaterial(material, true, function (rgba) {
          expect(rgba).toEqual([0, 255, 0, 255]);
        });
        material.uniforms.image = "./Data/Images/Blue.png";
        return pollToPromise(function () {
          addMaterial(material);
          scene.renderForSpecs();
          return material._textures["image"].id !== greenTextureId;
        }).then(async function () {
          await renderMaterial(material, true, function (rgba) {
            expect(rgba).toEqual([0, 0, 255, 255]);
          });
        });
      });
    });

    it("handles when material image is changed from some image to invalid image", async function () {
      const material = Material.fromType(Material.ImageType, {
        image: "./Data/Images/Green.png",
        color: Color.WHITE,
      });
      let greenTextureId;

      return pollToPromise(function () {
        addMaterial(material);
        scene.renderForSpecs();
        return material._textures["image"] !== material._defaultTexture;
      }).then(async function () {
        greenTextureId = material._textures["image"].id;
        await renderMaterial(material, true, function (rgba) {
          expect(rgba).toEqual([0, 255, 0, 255]);
        });
        material.uniforms.image = "i_dont_exist.png";
        return pollToPromise(function () {
          addMaterial(material);
          scene.renderForSpecs();
          return material._textures["image"].id !== greenTextureId;
        }).then(async function () {
          await renderMaterial(material, true, function (rgba) {
            expect(rgba).toEqual([255, 255, 255, 255]);
          });
        });
      });
    });

    it("throws with source and components in same template", function () {
      expect(function () {
        return new Material({
          strict: true,
          fabric: {
            components: {
              diffuse: "vec3f(0.0, 0.0, 0.0)",
            },
            source:
              "czm_material czm_getMaterial(czm_materialInput materialInput)\n{\n" +
              "czm_material material = czm_getDefaultMaterial(materialInput);\n" +
              "return material;\n}\n",
          },
        });
      }).toThrowDeveloperError();

      expect(function () {
        return new Material({
          strict: true,
          fabric: {
            type: "DiffuseMap",
            components: {
              diffuse: "vec3f(0.0, 0.0, 0.0)",
            },
          },
        });
      }).toThrowDeveloperError();
    });

    it("throws with duplicate names in materials and uniforms", function () {
      expect(function () {
        return new Material({
          strict: false,
          fabric: {
            uniforms: {
              first: 0.0,
              second: 0.0,
            },
            materials: {
              second: {},
            },
          },
        });
      }).toThrowDeveloperError();
    });

    it("throws with invalid template type", function () {
      expect(function () {
        return new Material({
          strict: true,
          fabric: {
            invalid: 3.0,
          },
        });
      }).toThrowDeveloperError();
    });

    it("throws with invalid component type", function () {
      expect(function () {
        return new Material({
          strict: true,
          fabric: {
            components: {
              difuse: "vec3f(0.0, 0.0, 0.0)",
            },
          },
        });
      }).toThrowDeveloperError();
    });

    it("throws with invalid uniform type", function () {
      expect(function () {
        return new Material({
          strict: true,
          fabric: {
            uniforms: {
              value: {
                x: 0.0,
                y: 0.0,
                z: 0.0,
                w: 0.0,
                t: 0.0,
              },
            },
          },
        });
      }).toThrowDeveloperError();

      expect(function () {
        return new Material({
          strict: true,
          fabric: {
            uniforms: {
              value: [0.0, 0.0, 0.0, 0.0, 0.0],
            },
          },
        });
      }).toThrowDeveloperError();
    });

    it("throws with unused channels", async function () {
      expect(function () {
        return new Material({
          strict: true,
          fabric: {
            uniforms: {
              nonexistant: "rgb",
            },
          },
        });
      }).toThrowDeveloperError();

      // If strict is false, unused uniform strings are ignored.
      const material = new Material({
        strict: false,
        fabric: {
          uniforms: {
            nonexistant: "rgb",
          },
        },
      });
      await renderMaterial(material);
    });

    it("throws with unused uniform", async function () {
      expect(function () {
        return new Material({
          strict: true,
          fabric: {
            uniforms: {
              first: {
                x: 0.0,
                y: 0.0,
                z: 0.0,
              },
            },
          },
        });
      }).toThrowDeveloperError();

      // If strict is false, unused uniforms are ignored.
      const material = new Material({
        strict: false,
        fabric: {
          uniforms: {
            first: {
              x: 0.0,
              y: 0.0,
              z: 0.0,
            },
          },
        },
      });
      await renderMaterial(material);
    });

    it("throws with unused material", async function () {
      expect(function () {
        return new Material({
          strict: true,
          fabric: {
            materials: {
              first: {
                type: "DiffuseMap",
              },
            },
          },
        });
      }).toThrowDeveloperError();

      // If strict is false, unused materials are ignored.
      const material = new Material({
        strict: false,
        fabric: {
          materials: {
            first: {
              type: "DiffuseMap",
            },
          },
        },
      });
      await renderMaterial(material);
    });

    it("throws with invalid type sent to fromType", function () {
      expect(function () {
        return Material.fromType("Nothing");
      }).toThrowDeveloperError();
    });

    it("destroys material with texture", async function () {
      const material = Material.fromType(Material.DiffuseMapType);
      material.uniforms.image = "./Data/Images/Green.png";

      await renderMaterial(material);

      return pollToPromise(function () {
        const result = material._loadedImages.length !== 0;
        scene.renderForSpecs();
        return result;
      }).then(function () {
        material.destroy();
        expect(material.isDestroyed()).toEqual(true);
      });
    });

    it("destroys sub-materials", async function () {
      const material = new Material({
        strict: true,
        fabric: {
          materials: {
            diffuseMap: {
              type: "DiffuseMap",
            },
          },
          uniforms: {
            value: {
              x: 0.0,
              y: 0.0,
              z: 0.0,
            },
          },
          components: {
            diffuse: "value + diffuseMap.diffuse",
          },
        },
      });
      material.materials.diffuseMap.uniforms.image = "./Data/Images/Green.png";

      await renderMaterial(material);

      return pollToPromise(function () {
        const result = material.materials.diffuseMap._loadedImages.length !== 0;
        scene.renderForSpecs();
        return result;
      }).then(function () {
        const diffuseMap = material.materials.diffuseMap;
        material.destroy();
        expect(material.isDestroyed()).toEqual(true);
        expect(diffuseMap.isDestroyed()).toEqual(true);
      });
    });

    it("does not destroy default material", async function () {
      const material = Material.fromType(Material.DiffuseMapType);
      await renderMaterial(material);
      material.destroy();
    });

    it("throws when loaded async and image loading fails", async function () {
      spyOn(Resource.prototype, "fetchImage").and.callFake(function () {
        return Promise.reject(new DeveloperError("Image loading failed"));
      });

      await expectAsync(
        Material.fromTypeAsync("DiffuseMap", {
          image: "i_dont_exist.png",
        }),
      ).toBeRejectedWithDeveloperError("Image loading failed");
    });
  },
  "WebGL",
);
