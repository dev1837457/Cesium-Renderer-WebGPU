import {
  BoundingSphere,
  BoxGeometry,
  Cartesian2,
  Cartesian3,
  Color,
  ColorGeometryInstanceAttribute,
  ComponentDatatype,
  FixedFrameTransforms,
  GeometryInstance,
  HeadingPitchRange,
  HeadingPitchRoll,
  JulianDate,
  Math as CesiumMath,
  Matrix4,
  OrthographicOffCenterFrustum,
  PixelFormat,
  defined,
} from "@cesium/core";
import {
  EllipsoidTerrainProvider,
  HeightmapTerrainData,
  Context,
  Camera,
  DirectionalLight,
  Globe,
  Model,
  PerInstanceColorAppearance,
  Primitive,
  ShadowMap,
  ShadowMode,
} from "../../index.js";
import { createWebGPUScene } from "../../../../Specs/createScene.js";
import {
  readWebGPUScenePixels,
  withWebGPUCanvasSize,
  withWebGPUValidation,
} from "../../../../Specs/webgpu.js";
import pollToPromise from "../../../../Specs/pollToPromise.js";

describe(
  "Scene/ShadowMap",
  function () {
    let scene;
    let sunShadowMap;
    const backgroundColor = [0, 0, 0, 255];

    const longitude = -1.31968;
    const latitude = 0.4101524;
    const height = 0.0;
    const boxHeight = 4.0;
    const floorHeight = -1.0;

    const boxUrl = "./Data/Models/glTF-2.0/Box/glTF/Box.gltf";
    const boxTranslucentUrl =
      "./Data/Models/glTF-2.0/BoxInterleavedTranslucent/glTF/BoxInterleavedTranslucent.gltf";
    const boxNoNormalsUrl =
      "./Data/Models/glTF-2.0/BoxNoNormals/glTF/BoxNoNormals.gltf";
    const boxCutoutUrl = "./Data/Models/glTF-2.0/BoxCutout/glTF/BoxCutout.gltf";
    const boxInvertedUrl =
      "./Data/Models/glTF-2.0/BoxInverted/glTF/BoxInverted.gltf";

    let box;
    let boxTranslucent;
    // copy of box that can be repositioned in the scene
    let boxPointLights;
    let boxCutout;
    let boxNoNormals;

    let room;
    let floor;
    let floorTranslucent;

    let primitiveBox;
    let primitiveBoxRTC;
    let primitiveBoxTranslucent;
    let primitiveFloor;
    let primitiveFloorRTC;

    beforeAll(async function () {
      scene = await createWebGPUScene();
      scene.frameState.scene3DOnly = true;
      Color.unpack(backgroundColor, 0, scene.backgroundColor);

      sunShadowMap = scene.shadowMap;

      const boxOrigin = Cartesian3.fromRadians(longitude, latitude, boxHeight);
      const boxTransform = FixedFrameTransforms.headingPitchRollToFixedFrame(
        boxOrigin,
        new HeadingPitchRoll(),
      );

      const boxScale = 0.5;
      const boxScaleCartesian = new Cartesian3(boxScale, boxScale, boxScale);
      const boxTransformNoNormals = new Matrix4();
      Matrix4.setScale(boxTransform, boxScaleCartesian, boxTransformNoNormals);

      const floorOrigin = Cartesian3.fromRadians(
        longitude,
        latitude,
        floorHeight,
      );
      const floorTransform = FixedFrameTransforms.headingPitchRollToFixedFrame(
        floorOrigin,
        new HeadingPitchRoll(),
      );

      const roomOrigin = Cartesian3.fromRadians(longitude, latitude, height);
      const roomTransform = FixedFrameTransforms.headingPitchRollToFixedFrame(
        roomOrigin,
        new HeadingPitchRoll(),
      );

      const modelPromises = [];
      modelPromises.push(
        loadModel({
          url: boxUrl,
          modelMatrix: boxTransform,
          scale: boxScale,
          show: false,
        }).then(function (model) {
          box = model;
        }),
      );
      modelPromises.push(
        loadModel({
          url: boxTranslucentUrl,
          modelMatrix: boxTransform,
          scale: boxScale,
          show: false,
        }).then(function (model) {
          boxTranslucent = model;
        }),
      );
      modelPromises.push(
        loadModel({
          url: boxUrl,
          modelMatrix: boxTransform,
          scale: 0.2,
          show: false,
        }).then(function (model) {
          boxPointLights = model;
        }),
      );
      modelPromises.push(
        loadModel({
          url: boxCutoutUrl,
          modelMatrix: boxTransform,
          scale: boxScale,
          incrementallyLoadTextures: false,
          show: false,
        }).then(function (model) {
          boxCutout = model;
        }),
      );
      modelPromises.push(
        loadModel({
          gltf: boxNoNormalsUrl,
          modelMatrix: boxTransformNoNormals,
          show: false,
        }).then(function (model) {
          boxNoNormals = model;
        }),
      );
      modelPromises.push(
        loadModel({
          url: boxUrl,
          modelMatrix: floorTransform,
          scale: 2.0,
          show: false,
        }).then(function (model) {
          floor = model;
        }),
      );
      modelPromises.push(
        loadModel({
          url: boxTranslucentUrl,
          modelMatrix: floorTransform,
          scale: 2.0,
          show: false,
        }).then(function (model) {
          floorTranslucent = model;
        }),
      );
      modelPromises.push(
        loadModel({
          url: boxInvertedUrl,
          modelMatrix: roomTransform,
          scale: 8.0,
          show: false,
        }).then(function (model) {
          room = model;
        }),
      );

      primitiveBox = createPrimitive(boxTransform, 0.5, Color.RED);
      primitiveBoxRTC = createPrimitiveRTC(boxTransform, 0.5, Color.RED);
      primitiveBoxTranslucent = createPrimitive(
        boxTransform,
        0.5,
        Color.RED.withAlpha(0.5),
      );
      primitiveFloor = createPrimitive(floorTransform, 2.0, Color.RED);
      primitiveFloorRTC = createPrimitiveRTC(floorTransform, 2.0, Color.RED);

      return Promise.all(modelPromises);
    });

    function createPrimitive(transform, size, color) {
      return scene.primitives.add(
        new Primitive({
          geometryInstances: new GeometryInstance({
            geometry: BoxGeometry.fromDimensions({
              dimensions: new Cartesian3(size, size, size),
              vertexFormat: PerInstanceColorAppearance.VERTEX_FORMAT,
            }),
            modelMatrix: transform,
            attributes: {
              color: ColorGeometryInstanceAttribute.fromColor(color),
            },
          }),
          appearance: new PerInstanceColorAppearance({
            translucent: false,
            closed: true,
          }),
          asynchronous: false,
          show: false,
          shadows: ShadowMode.ENABLED,
        }),
      );
    }

    function createPrimitiveRTC(transform, size, color) {
      const boxGeometry = BoxGeometry.createGeometry(
        BoxGeometry.fromDimensions({
          vertexFormat: PerInstanceColorAppearance.VERTEX_FORMAT,
          dimensions: new Cartesian3(size, size, size),
        }),
      );

      const positions = boxGeometry.attributes.position.values;
      const newPositions = new Float32Array(positions.length);
      for (let i = 0; i < positions.length; ++i) {
        newPositions[i] = positions[i];
      }
      boxGeometry.attributes.position.values = newPositions;
      boxGeometry.attributes.position.componentDatatype =
        ComponentDatatype.FLOAT;

      BoundingSphere.transform(
        boxGeometry.boundingSphere,
        transform,
        boxGeometry.boundingSphere,
      );

      const boxGeometryInstance = new GeometryInstance({
        geometry: boxGeometry,
        attributes: {
          color: ColorGeometryInstanceAttribute.fromColor(color),
        },
      });

      return scene.primitives.add(
        new Primitive({
          geometryInstances: boxGeometryInstance,
          appearance: new PerInstanceColorAppearance({
            translucent: false,
            closed: true,
          }),
          asynchronous: false,
          rtcCenter: boxGeometry.boundingSphere.center,
          show: false,
          shadows: ShadowMode.ENABLED,
        }),
      );
    }

    async function loadModel(options) {
      const model = scene.primitives.add(
        await Model.fromGltfAsync({
          environmentMapOptions: {
            enabled: false,
          },
          ...options,
        }),
      );
      await pollToPromise(
        function () {
          // Render scene to progressively load the model
          scene.render();
          return model.ready;
        },
        { timeout: 10000 },
      );
      return model;
    }

    /**
     * Repeatedly calls render until the load queue is empty. Returns a promise that resolves
     * when the load queue is empty.
     */
    function loadGlobe() {
      return pollToPromise(function () {
        scene.render();
        const globe = scene.globe;
        return (
          globe._surface._tileLoadQueueHigh.length === 0 &&
          globe._surface._tileLoadQueueMedium.length === 0 &&
          globe._surface._tileLoadQueueLow.length === 0 &&
          globe._surface._debug.tilesWaitingForChildren === 0
        );
      });
    }

    afterAll(function () {
      scene?.destroyForSpecs();
    });

    afterEach(function () {
      const length = scene.primitives.length;
      for (let i = 0; i < length; ++i) {
        scene.primitives.get(i).show = false;
      }

      scene.globe = undefined;
      scene.shadowMap = scene.shadowMap && scene.shadowMap.destroy();
    });

    function createCascadedShadowMap() {
      const center = Cartesian3.fromRadians(longitude, latitude, height);
      scene.camera.lookAt(
        center,
        new HeadingPitchRange(0.0, CesiumMath.toRadians(-70.0), 5.0),
      );

      // Create light camera pointing straight down
      const lightCamera = new Camera(scene);
      lightCamera.lookAt(center, new Cartesian3(0.0, 0.0, 1.0));

      scene.shadowMap = new ShadowMap({
        context: scene.context,
        lightCamera: lightCamera,
      });
    }

    function createSingleCascadeShadowMap() {
      const center = Cartesian3.fromRadians(longitude, latitude, height);
      scene.camera.lookAt(
        center,
        new HeadingPitchRange(0.0, CesiumMath.toRadians(-70.0), 5.0),
      );

      // Create light camera pointing straight down
      const lightCamera = new Camera(scene);
      lightCamera.lookAt(center, new Cartesian3(0.0, 0.0, 1.0));

      scene.shadowMap = new ShadowMap({
        context: scene.context,
        lightCamera: lightCamera,
        numberOfCascades: 1,
      });
    }

    function createShadowMapForDirectionalLight() {
      const center = Cartesian3.fromRadians(longitude, latitude, height);
      scene.camera.lookAt(
        center,
        new HeadingPitchRange(0.0, CesiumMath.toRadians(-70.0), 5.0),
      );

      const frustum = new OrthographicOffCenterFrustum();
      frustum.left = -50.0;
      frustum.right = 50.0;
      frustum.bottom = -50.0;
      frustum.top = 50.0;
      frustum.near = 1.0;
      frustum.far = 1000;

      // Create light camera pointing straight down
      const lightCamera = new Camera(scene);
      lightCamera.frustum = frustum;
      lightCamera.lookAt(center, new Cartesian3(0.0, 0.0, 20.0));

      scene.shadowMap = new ShadowMap({
        context: scene.context,
        lightCamera: lightCamera,
        cascadesEnabled: false,
      });
    }

    function createShadowMapForSpotLight() {
      const center = Cartesian3.fromRadians(longitude, latitude, height);
      scene.camera.lookAt(
        center,
        new HeadingPitchRange(0.0, CesiumMath.toRadians(-70.0), 5.0),
      );

      const lightCamera = new Camera(scene);
      lightCamera.frustum.fov = CesiumMath.PI_OVER_TWO;
      lightCamera.frustum.aspectRatio = 1.0;
      lightCamera.frustum.near = 1.0;
      lightCamera.frustum.far = 1000.0;
      lightCamera.lookAt(center, new Cartesian3(0.0, 0.0, 20.0));

      scene.shadowMap = new ShadowMap({
        context: scene.context,
        lightCamera: lightCamera,
        cascadesEnabled: false,
      });
    }

    function createShadowMapForPointLight() {
      const center = Cartesian3.fromRadians(longitude, latitude, height);
      scene.camera.lookAt(
        center,
        new HeadingPitchRange(0.0, CesiumMath.toRadians(-70.0), 5.0),
      );

      const lightCamera = new Camera(scene);
      lightCamera.position = center;

      scene.shadowMap = new ShadowMap({
        context: scene.context,
        lightCamera: lightCamera,
        isPointLight: true,
      });
    }

    async function renderAndExpect(rgba, time) {
      await expectAsync(
        Promise.resolve({
          scene: scene,
          time: time,
          primeShadowMap: true,
        }),
      ).toRender(rgba);
    }

    async function renderAndReadPixels(time) {
      let color;

      await expectAsync(
        Promise.resolve({
          scene: scene,
          primeShadowMap: true,
          time,
        }),
      ).toRenderAndCall(function (rgba) {
        color = rgba;
      });

      return color;
    }

    async function renderAndCall(expectationCallback, time, customScene) {
      await expectAsync(
        Promise.resolve({
          scene: defined(customScene) ? customScene : scene,
          time: time,
          primeShadowMap: true,
        }),
      ).toRenderAndCall(function (rgba) {
        expectationCallback(rgba);
      });
    }

    async function readShadowPixels() {
      await withWebGPUValidation(scene.context, () => scene.renderForSpecs());
      return readWebGPUScenePixels(scene);
    }

    async function verifyShadows(caster, receiver) {
      caster.shadows = ShadowMode.ENABLED;
      receiver.shadows = ShadowMode.ENABLED;

      scene.shadowMap.enabled = false;
      const unshadowedColor = await readShadowPixels();
      const background = new Uint8Array(backgroundColor);
      expect(unshadowedColor).not.toEqual(background);

      scene.shadowMap.enabled = true;
      const shadowedColor = await readShadowPixels();
      expect(shadowedColor).not.toEqual(background);
      expect(shadowedColor).not.toEqual(unshadowedColor);

      caster.shadows = ShadowMode.DISABLED;
      expect(await readShadowPixels()).toEqual(unshadowedColor);
      caster.shadows = ShadowMode.ENABLED;
      expect(await readShadowPixels()).toEqual(shadowedColor);

      receiver.shadows = ShadowMode.DISABLED;
      expect(await readShadowPixels()).toEqual(unshadowedColor);
      receiver.shadows = ShadowMode.ENABLED;
      expect(await readShadowPixels()).toEqual(shadowedColor);

      scene.camera.moveRight(0.5);
      expect(await readShadowPixels()).toEqual(unshadowedColor);
    }

    it("sets default shadow map properties", function () {
      scene.shadowMap = new ShadowMap({
        context: scene.context,
        lightCamera: new Camera(scene),
      });

      expect(scene.shadowMap.enabled).toBe(true);
      expect(scene.shadowMap.softShadows).toBe(false);
      expect(scene.shadowMap.isPointLight).toBe(false);
      expect(scene.shadowMap._isSpotLight).toBe(false);
      expect(scene.shadowMap._cascadesEnabled).toBe(true);
      expect(scene.shadowMap._numberOfCascades).toBe(4);
      expect(scene.shadowMap._normalOffset).toBe(true);
    });

    it("throws without options.context", function () {
      expect(function () {
        scene.shadowMap = new ShadowMap({
          lightCamera: new Camera(scene),
        });
      }).toThrowDeveloperError();
    });

    it("throws without options.lightCamera", function () {
      expect(function () {
        scene.shadowMap = new ShadowMap({
          context: scene.context,
        });
      }).toThrowDeveloperError();
    });

    it("throws when options.numberOfCascades is not one or four", function () {
      expect(function () {
        scene.shadowMap = new ShadowMap({
          context: scene.context,
          lightCamera: new Camera(scene),
          numberOfCascades: 3,
        });
      }).toThrowDeveloperError();
    });

    it("Model casts shadows onto another model", async function () {
      box.show = true;
      floor.show = true;
      createCascadedShadowMap();
      await verifyShadows(box, floor);
    });

    it("translucent Model casts shadows onto another model", async function () {
      boxTranslucent.show = true;
      floor.show = true;
      createCascadedShadowMap();
      await verifyShadows(boxTranslucent, floor);
    });

    it("Model without normals casts shadows onto another model", async function () {
      boxNoNormals.show = true;
      floor.show = true;
      createCascadedShadowMap();
      await verifyShadows(boxNoNormals, floor);
    });

    it("Model with cutout texture casts shadows onto another model", async function () {
      boxCutout.show = true;
      floor.show = true;
      createCascadedShadowMap();

      // Render without shadows
      scene.shadowMap.enabled = false;

      const unshadowedColor = await readShadowPixels();
      const background = new Uint8Array(backgroundColor);
      expect(unshadowedColor).not.toEqual(background);

      // Render with shadows. The area should not be shadowed because the box's texture is transparent in the center.
      scene.shadowMap.enabled = true;
      expect(await readShadowPixels()).toEqual(unshadowedColor);

      const { canvas } = scene;
      const originalSize = [canvas.width, canvas.height];
      canvas.width = 64;
      canvas.height = 64;
      scene.shadowMap.size = 128;
      try {
        const shadowed = await readShadowPixels();
        boxCutout.shadows = ShadowMode.DISABLED;
        const lit = await readShadowPixels();

        let shadedPixels = 0;
        for (let offset = 0; offset < lit.length; offset += 4) {
          if (shadowed[offset] < lit[offset]) {
            shadedPixels++;
          }
        }
        expect(shadedPixels).toBeGreaterThan(0);
      } finally {
        boxCutout.shadows = ShadowMode.ENABLED;
        [canvas.width, canvas.height] = originalSize;
      }
    });

    it("primitive casts shadows onto another primitive", async function () {
      primitiveBox.show = true;
      primitiveFloor.show = true;
      createCascadedShadowMap();
      await verifyShadows(primitiveBox, primitiveFloor);
    });

    it("RTC primitive casts shadows onto another RTC primitive", async function () {
      primitiveBoxRTC.show = true;
      primitiveFloorRTC.show = true;
      createCascadedShadowMap();
      await verifyShadows(primitiveBoxRTC, primitiveFloorRTC);
    });

    it("translucent primitive casts shadows onto another primitive", async function () {
      primitiveBoxTranslucent.show = true;
      primitiveFloor.show = true;
      createCascadedShadowMap();
      await verifyShadows(primitiveBoxTranslucent, primitiveFloor);
    });

    it("Model casts shadow onto globe", async function () {
      box.show = true;
      scene.globe = new Globe();
      scene.camera.frustum._sseDenominator = 0.005;
      createCascadedShadowMap();

      await loadGlobe();
      await verifyShadows(box, scene.globe);
    });

    it("globe casts shadow onto globe", function () {
      scene.globe = new Globe();
      scene.camera.frustum._sseDenominator = 0.01;

      const center = Cartesian3.fromRadians(longitude, latitude, height);
      scene.camera.lookAt(
        center,
        new HeadingPitchRange(0.0, CesiumMath.toRadians(-70.0), 5.0),
      );

      // Create light camera that is angled horizontally
      const lightCamera = new Camera(scene);
      lightCamera.lookAt(center, new Cartesian3(1.0, 0.0, 0.1));

      scene.shadowMap = new ShadowMap({
        context: scene.context,
        lightCamera: lightCamera,
      });

      // Instead of the default flat tile, add a ridge that will cast shadows
      spyOn(
        EllipsoidTerrainProvider.prototype,
        "requestTileGeometry",
      ).and.callFake(function () {
        const width = 16;
        const height = 16;
        const buffer = new Uint8Array(width * height);
        for (let i = 0; i < buffer.length; ++i) {
          const row = i % width;
          if (row > 6 && row < 10) {
            buffer[i] = 1;
          }
        }
        return new HeightmapTerrainData({
          buffer: buffer,
          width: width,
          height: height,
        });
      });

      return loadGlobe().then(async function () {
        // Render without shadows
        scene.shadowMap.enabled = false;

        let unshadowedColor;
        await renderAndCall(function (rgba) {
          unshadowedColor = rgba;
          expect(rgba).not.toEqual(backgroundColor);
        });

        // Render with globe casting off
        scene.shadowMap.enabled = true;
        scene.globe.shadows = ShadowMode.DISABLED;
        await renderAndExpect(unshadowedColor);

        // Render with globe casting on
        scene.globe.shadows = ShadowMode.ENABLED;
        await renderAndCall(function (rgba) {
          expect(rgba).not.toEqual(backgroundColor);
          expect(rgba).not.toEqual(unshadowedColor);
        });
      });
    });

    it("changes light direction", async function () {
      box.show = true;
      floor.show = true;

      const center = Cartesian3.fromRadians(longitude, latitude, height);
      scene.camera.lookAt(
        center,
        new HeadingPitchRange(0.0, CesiumMath.toRadians(-70.0), 5.0),
      );

      // Create light camera pointing straight down
      const lightCamera = new Camera(scene);
      lightCamera.lookAt(center, new Cartesian3(0.0, 0.0, 1.0));

      scene.shadowMap = new ShadowMap({
        context: scene.context,
        lightCamera: lightCamera,
      });

      // Render with shadows
      const shadowedColor = await renderAndReadPixels();

      // Move the camera away from the shadow
      scene.camera.moveLeft(0.5);
      await renderAndCall(function (rgba) {
        expect(rgba).not.toEqual(backgroundColor);
        expect(rgba).not.toEqual(shadowedColor);
      });

      // Change the light direction so the unshadowed area is now shadowed
      lightCamera.lookAt(center, new Cartesian3(0.1, 0.0, 1.0));
      await renderAndExpect(shadowedColor);
    });

    it("sun shadow map works", async function () {
      box.show = true;
      floor.show = true;

      const startTime = new JulianDate(2457561.211806); // Sun pointing straight above
      const endTime = new JulianDate(2457561.276389); // Sun at an angle

      const center = Cartesian3.fromRadians(longitude, latitude, height);
      scene.camera.lookAt(
        center,
        new HeadingPitchRange(0.0, CesiumMath.toRadians(-90.0), 2.0),
      );

      // Use the default shadow map which uses the sun as a light source
      scene.shadowMap = sunShadowMap;

      // Render without shadows
      scene.shadowMap.enabled = false;

      let unshadowedColor;
      await renderAndCall(function (rgba) {
        unshadowedColor = rgba;
        expect(rgba).not.toEqual(backgroundColor);
      }, startTime);

      // Render with shadows
      let shadowedColor;
      scene.shadowMap.enabled = true;
      await renderAndCall(function (rgba) {
        shadowedColor = rgba;
        expect(rgba).not.toEqual(backgroundColor);
        expect(rgba).not.toEqual(unshadowedColor);

        // The floor is red, and when shadowed, the red
        // component should be darker
        const shadowedRed = rgba[0];
        const unshadowedRed = unshadowedColor[0];
        expect(shadowedRed).toBeLessThan(unshadowedRed);
      }, startTime);

      // Change the time so that the shadows are no longer pointing straight down
      await renderAndCall(function (rgba) {
        expect(rgba).not.toEqual(backgroundColor);
        expect(rgba).not.toEqual(shadowedColor);
        expect(rgba).not.toEqual(unshadowedColor);

        // After changing the sunlight direction, the floor will appear
        // a bit darker, but not as dark as when it was shadowed by the box
        const red = rgba[0];
        const unshadowedRed = unshadowedColor[0];
        const shadowedRed = shadowedColor[0];
        expect(red).toBeGreaterThan(shadowedRed);
        expect(red).toBeLessThan(unshadowedRed);
      }, endTime);

      scene.shadowMap = undefined;
    });

    it("uses scene's light source", async function () {
      const originalLight = scene.light;

      box.show = true;
      floor.show = true;

      const lightDirectionAbove = new Cartesian3(
        -0.22562675028973597,
        0.8893549458095356,
        -0.3976686433675793,
      ); // Light pointing straight above
      const lightDirectionAngle = new Cartesian3(
        0.14370705890272903,
        0.9062077731227641,
        -0.3976628636840613,
      ); // Light at an angle

      const center = Cartesian3.fromRadians(longitude, latitude, height);
      scene.camera.lookAt(
        center,
        new HeadingPitchRange(0.0, CesiumMath.toRadians(-90.0), 2.0),
      );

      // Use the default shadow map which uses the scene's light source
      scene.light = new DirectionalLight({
        direction: lightDirectionAbove,
      });
      scene.shadowMap = sunShadowMap;

      // Render without shadows
      scene.shadowMap.enabled = false;

      let unshadowedColor;
      await renderAndCall(function (rgba) {
        unshadowedColor = rgba;
        expect(rgba).not.toEqual(backgroundColor);
      });

      // Render with shadows
      scene.shadowMap.enabled = true;
      let shadowedColor;
      await renderAndCall(function (rgba) {
        shadowedColor = rgba;
        expect(rgba).not.toEqual(backgroundColor);
        expect(rgba).not.toEqual(unshadowedColor);

        // The floor is red, and when shadowed, the red
        // component should be darker
        const shadowedRed = rgba[0];
        const unshadowedRed = unshadowedColor[0];
        expect(shadowedRed).toBeLessThan(unshadowedRed);
      });

      // Change the light so that the shadows are no longer pointing straight down
      scene.light = new DirectionalLight({
        direction: lightDirectionAngle,
      });
      await renderAndCall(function (rgba) {
        expect(rgba).not.toEqual(backgroundColor);
        expect(rgba).not.toEqual(shadowedColor);
        expect(rgba).not.toEqual(unshadowedColor);

        // After changing the light direction, the floor will appear
        // a bit darker, but not as dark as when it was shadowed by the box
        const red = rgba[0];
        const unshadowedRed = unshadowedColor[0];
        const shadowedRed = shadowedColor[0];
        expect(red).toBeGreaterThan(shadowedRed);
        expect(red).toBeLessThan(unshadowedRed);
      });

      scene.shadowMap = undefined;
      scene.light = originalLight;
    });

    it("single cascade shadow map", async function () {
      box.show = true;
      floor.show = true;
      createSingleCascadeShadowMap();
      await verifyShadows(box, floor);
    });

    it("directional shadow map", async function () {
      box.show = true;
      floor.show = true;
      createShadowMapForDirectionalLight();
      await verifyShadows(box, floor);
    });

    it("spot light shadow map", async function () {
      box.show = true;
      floor.show = true;
      createShadowMapForSpotLight();
      await verifyShadows(box, floor);
    });

    it("point light shadows", async function () {
      boxPointLights.show = true;

      // Check that shadows are cast from all directions.
      // Place the point light in the middle of an enclosed area and place a box on each side.
      room.show = true;
      createShadowMapForPointLight();

      const longitudeSpacing = 0.0000003419296208325038;
      const latitudeSpacing = 0.000000315782;
      const heightSpacing = 2.0;

      const origins = [
        Cartesian3.fromRadians(longitude, latitude + latitudeSpacing, height),
        Cartesian3.fromRadians(longitude, latitude - latitudeSpacing, height),
        Cartesian3.fromRadians(longitude + longitudeSpacing, latitude, height),
        Cartesian3.fromRadians(longitude - longitudeSpacing, latitude, height),
        Cartesian3.fromRadians(longitude, latitude, height - heightSpacing),
        Cartesian3.fromRadians(longitude, latitude, height + heightSpacing),
      ];

      const offsets = [
        new HeadingPitchRange(0.0, 0.0, 0.1),
        new HeadingPitchRange(CesiumMath.PI, 0.0, 0.1),
        new HeadingPitchRange(CesiumMath.PI_OVER_TWO, 0.0, 0.1),
        new HeadingPitchRange(CesiumMath.THREE_PI_OVER_TWO, 0.0, 0.1),
        new HeadingPitchRange(0, -CesiumMath.PI_OVER_TWO, 0.1),
        new HeadingPitchRange(0, CesiumMath.PI_OVER_TWO, 0.1),
      ];

      for (let i = 0; i < 6; ++i) {
        boxPointLights.modelMatrix =
          FixedFrameTransforms.headingPitchRollToFixedFrame(
            origins[i],
            new HeadingPitchRoll(),
          );
        scene.render(); // Model is pre-loaded, render one frame to update the model matrix

        scene.camera.lookAt(origins[i], offsets[i]);
        scene.camera.moveForward(0.5);

        // Render without shadows
        scene.shadowMap.enabled = false;
        const unshadowedColor = await readShadowPixels();
        const background = new Uint8Array(backgroundColor);
        expect(unshadowedColor).not.toEqual(background);

        scene.shadowMap.enabled = true;
        const shadowed = await readShadowPixels();
        expect(shadowed).not.toEqual(background);
        expect(shadowed).not.toEqual(unshadowedColor);

        // Check that setting a smaller radius works
        const radius = scene.shadowMap._pointLightRadius;
        scene.shadowMap._pointLightRadius = 3.0;
        expect(await readShadowPixels()).toEqual(unshadowedColor);
        scene.shadowMap._pointLightRadius = radius;

        // Move the camera away from the shadow
        scene.camera.moveRight(0.5);
        expect(await readShadowPixels()).toEqual(unshadowedColor);
      }
    });

    it("changes size", async function () {
      box.show = true;
      floor.show = true;
      createCascadedShadowMap();

      // Render with shadows
      const shadowedColor = await renderAndReadPixels();

      // Change size
      scene.shadowMap.size = 256;
      await renderAndExpect(shadowedColor);

      // Cascaded shadows combine four maps into one texture
      expect(scene.shadowMap._shadowMapTexture.width).toBe(512);
      expect(scene.shadowMap._shadowMapTexture.height).toBe(512);
      expect(scene.shadowMap.size).toBe(256);
    });

    it("enable debugCascadeColors", async function () {
      box.show = true;
      floor.show = true;
      createCascadedShadowMap();

      // Render with shadows
      const startTime = new JulianDate(2457561.211806); // Sun pointing straight above
      const shadowedColor = await renderAndReadPixels();

      // Render cascade colors
      scene.shadowMap.debugCascadeColors = true;
      expect(scene.shadowMap.dirty).toBe(true);
      await renderAndCall(function (rgba) {
        expect(rgba).not.toEqual(backgroundColor);
        expect(rgba).not.toEqual(shadowedColor);
      }, startTime);
    });

    it("enable soft shadows", async function () {
      await withWebGPUCanvasSize(scene, 65, 65, async () => {
        box.show = true;
        floor.show = true;
        box.shadows = ShadowMode.ENABLED;
        floor.shadows = ShadowMode.ENABLED;
        createCascadedShadowMap();
        scene.shadowMap.size = 256;
        const time = new JulianDate(2457561.211806);

        scene.shadowMap.enabled = false;
        const unshadowed = await renderAndReadPixels(time);
        scene.shadowMap.enabled = true;
        const hard = await renderAndReadPixels(time);
        scene.shadowMap.softShadows = true;
        const soft = await renderAndReadPixels(time);

        // An edge pixel should receive partial light when percentage-closer filtering is on.
        const darkness = scene.shadowMap.darkness;
        expect(
          soft.some(
            (channel, i) =>
              i % 4 === 0 &&
              channel !== hard[i] &&
              channel > Math.round(unshadowed[i] * darkness) &&
              channel < unshadowed[i],
          ),
        ).toBeTrue();
      });
    });

    it("changes darkness", async function () {
      box.show = true;
      floor.show = true;
      createCascadedShadowMap();

      // Render without shadows
      scene.shadowMap.enabled = false;
      const unshadowedColor = await renderAndReadPixels();

      // Render with shadows
      scene.shadowMap.enabled = true;
      const shadowedColor = await renderAndReadPixels();

      scene.shadowMap.darkness = 0.5;
      await renderAndCall(function (rgba) {
        expect(rgba).not.toEqual(backgroundColor);
        expect(rgba).not.toEqual(unshadowedColor);
        expect(rgba).not.toEqual(shadowedColor);
      });
    });

    it("disables shadow fading", async function () {
      await withWebGPUCanvasSize(scene, 65, 65, async () => {
        box.show = true;
        floor.show = true;
        box.shadows = ShadowMode.ENABLED;
        floor.shadows = ShadowMode.ENABLED;
        createCascadedShadowMap();

        const center = Cartesian3.fromRadians(longitude, latitude, height);
        const lightCamera = scene.shadowMap._lightCamera;
        lightCamera.lookAt(center, new Cartesian3(1.0, 0.0, 0.08));
        const time = new JulianDate(2457561.211806);

        // Keep the grazing light's shadow inside the floor's footprint.
        const originalMatrix = Matrix4.clone(box.modelMatrix);
        box.modelMatrix = FixedFrameTransforms.eastNorthUpToFixedFrame(
          Cartesian3.fromRadians(longitude, latitude, 0.27),
        );
        try {
          const faded = await renderAndReadPixels(time);
          expect(scene.shadowMap._darkness).toBeGreaterThan(
            scene.shadowMap.darkness,
          );

          scene.shadowMap.fadingEnabled = false;
          const unfaded = await renderAndReadPixels(time);
          expect(unfaded.some((channel, i) => channel < faded[i])).toBeTrue();
        } finally {
          box.modelMatrix = originalMatrix;
        }
      });
    });

    it("uses a depth texture for the cascaded shadow map", async function () {
      box.show = true;
      floor.show = true;
      createCascadedShadowMap();

      await verifyShadows(box, floor);
      expect(scene.shadowMap._shadowMapTexture.pixelFormat).toEqual(
        PixelFormat.DEPTH_COMPONENT,
      );
    });

    it("does not render shadows when the camera is far away from any shadow receivers", async function () {
      box.show = true;
      floor.show = true;
      createCascadedShadowMap();

      await renderAndCall(function (rgba) {
        expect(scene.shadowMap.outOfView).toBe(false);
      });

      const center = Cartesian3.fromRadians(longitude, latitude, 200000);
      scene.camera.lookAt(
        center,
        new HeadingPitchRange(0.0, CesiumMath.toRadians(-70.0), 5.0),
      );

      await renderAndCall(function (rgba) {
        expect(scene.shadowMap.outOfView).toBe(true);
      });
    });

    it("does not render shadows when the light direction is below the horizon", async function () {
      box.show = true;
      floor.show = true;

      const center = Cartesian3.fromRadians(longitude, latitude, height);
      scene.camera.lookAt(
        center,
        new HeadingPitchRange(0.0, CesiumMath.toRadians(-70.0), 5.0),
      );

      // Create light camera pointing straight down
      const lightCamera = new Camera(scene);
      lightCamera.lookAt(center, new Cartesian3(0.0, 0.0, 1.0));

      scene.shadowMap = new ShadowMap({
        context: scene.context,
        lightCamera: lightCamera,
      });

      await renderAndCall(function (rgba) {
        expect(scene.shadowMap.outOfView).toBe(false);
      });

      // Change light direction
      lightCamera.lookAt(center, new Cartesian3(0.0, 0.0, -1.0));
      await renderAndCall(function (rgba) {
        expect(scene.shadowMap.outOfView).toBe(true);
      });
    });

    async function verifyDebugOverlay(commandCount) {
      const { canvas, shadowMap } = scene;
      const originalSize = [canvas.width, canvas.height];
      canvas.width = 64;
      canvas.height = 64;
      const pixel = { x: 56, y: 6, width: 1, height: 1 };
      try {
        const before = await readWebGPUScenePixels(scene, pixel);
        shadowMap.debugShow = true;
        await withWebGPUValidation(scene.context, () => scene.renderForSpecs());
        const overlay = await readWebGPUScenePixels(scene, pixel);
        expect(scene.frameState.commandList.length).toBe(commandCount);
        expect(overlay).not.toEqual(before);

        shadowMap.debugShow = false;
        expect(await readWebGPUScenePixels(scene, pixel)).toEqual(before);
        expect(scene.frameState.commandList.length).toBe(0);
      } finally {
        [canvas.width, canvas.height] = originalSize;
      }
    }

    it("enable debugShow for cascaded shadow map", async function () {
      createCascadedShadowMap();
      scene.shadowMap.debugFreezeFrame = true;

      // Shadow overlay, shadow volume, camera, and four pairs of cascade outlines and planes.
      await verifyDebugOverlay(13);
    });

    it("enable debugShow for fixed shadow map", async function () {
      createShadowMapForDirectionalLight();

      // Overlay, shadow volume outline, and shadow volume planes.
      await verifyDebugOverlay(3);
    });

    it("enable debugShow for point light shadow map", async function () {
      createShadowMapForPointLight();

      // Overlay and shadow volume outline.
      await verifyDebugOverlay(2);
    });

    it("enable fitNearFar", async function () {
      box.show = true;
      floor.show = true;
      createShadowMapForDirectionalLight();
      scene.shadowMap._fitNearFar = true; // True by default

      let shadowNearFit;
      let shadowFarFit;
      await renderAndCall(function (rgba) {
        shadowNearFit = scene.shadowMap._sceneCamera.frustum.near;
        shadowFarFit = scene.shadowMap._sceneCamera.frustum.far;
      });

      scene.shadowMap._fitNearFar = false;
      await renderAndCall(function (rgba) {
        const shadowNear = scene.shadowMap._sceneCamera.frustum.near;
        const shadowFar = scene.shadowMap._sceneCamera.frustum.far;

        // When fitNearFar is true the shadowed region is smaller
        expect(shadowNear).toBeLessThan(shadowNearFit);
        expect(shadowFar).toBeGreaterThan(shadowFarFit);
      });
    });

    it("set normalOffset", function () {
      createCascadedShadowMap();
      const shadowMap = scene.shadowMap;
      shadowMap.normalOffset = false;

      expect(shadowMap._normalOffset).toBe(false);
      expect(shadowMap._terrainBias.normalOffset).toBe(false);
      expect(shadowMap._primitiveBias.normalOffset).toBe(false);
      expect(shadowMap._pointBias.normalOffset).toBe(false);
    });

    it("set maximumDistance", async function () {
      box.show = true;
      floor.show = true;
      createCascadedShadowMap();

      // Render without shadows
      scene.shadowMap.enabled = false;
      let unshadowedColor;
      await renderAndCall(function (rgba) {
        expect(rgba).not.toEqual(backgroundColor);
        unshadowedColor = rgba;
      });

      // Render with shadows
      scene.shadowMap.enabled = true;
      await renderAndCall(function (rgba) {
        expect(rgba).not.toEqual(backgroundColor);
        expect(rgba).not.toEqual(unshadowedColor);
      });

      // Set a maximum distance where the shadows start to fade out
      scene.shadowMap.maximumDistance = 6.0;
      await renderAndCall(function (rgba) {
        expect(rgba).not.toEqual(backgroundColor);
        expect(rgba).not.toEqual(unshadowedColor);
      });

      // Set a maximimum distance where the shadows are not visible
      scene.shadowMap.maximumDistance = 3.0;
      await renderAndExpect(unshadowedColor);
    });

    it("picks the same model with shadow maps enabled and disabled", async function () {
      const spy = spyOn(Context.prototype, "draw").and.callThrough();
      boxTranslucent.show = true;
      floorTranslucent.show = true;
      createCascadedShadowMap();

      scene.shadowMap.enabled = false;
      await renderAndReadPixels();
      const unshadowedPick = await scene.pickAsync(Cartesian2.ZERO);
      expect(unshadowedPick).toBeDefined();

      scene.shadowMap.enabled = true;
      spy.calls.reset();
      await renderAndReadPixels();
      const isShadowCommand = (args) =>
        /^(cast|receive).*shadow/i.test(
          args[0].shaderProgram?.fragmentShaderEntryPoint,
        );
      expect(spy.calls.allArgs().some(isShadowCommand)).toBeTrue();

      spy.calls.reset();
      const shadowedPick = await scene.pickAsync(Cartesian2.ZERO);
      expect(shadowedPick.primitive).toBe(unshadowedPick.primitive);
      expect(spy.calls.allArgs().some(isShadowCommand)).toBeFalse();
    });

    it("Model updates derived commands when the shadow map is dirty", async function () {
      const spy1 = spyOn(
        ShadowMap,
        "createReceiveDerivedCommand",
      ).and.callThrough();
      const spy2 = spyOn(
        ShadowMap,
        "createCastDerivedCommand",
      ).and.callThrough();

      box.show = true;
      floor.show = true;
      createCascadedShadowMap();

      // Render without shadows
      scene.shadowMap.enabled = false;
      let unshadowedColor;
      await renderAndCall(function (rgba) {
        unshadowedColor = rgba;
        expect(rgba).not.toEqual(backgroundColor);
      });

      // Render with shadows
      scene.shadowMap.enabled = true;
      let shadowedColor;
      await renderAndCall(function (rgba) {
        shadowedColor = rgba;
        expect(rgba).not.toEqual(backgroundColor);
        expect(rgba).not.toEqual(unshadowedColor);
      });

      // Hide floor temporarily and change the shadow map
      floor.show = false;
      scene.shadowMap.debugCascadeColors = true;

      // Render a few frames
      let i;
      for (i = 0; i < 6; ++i) {
        scene.render();
      }

      const startTime = new JulianDate(2457561.211806); // Sun pointing straight above

      // Show the floor and render. The receive shadows shader should now be up-to-date.
      floor.show = true;
      await renderAndCall(function (rgba) {
        expect(rgba).not.toEqual(backgroundColor);
        expect(rgba).not.toEqual(unshadowedColor);
        expect(rgba).not.toEqual(shadowedColor);
      }, startTime);

      // Render a few more frames
      for (i = 0; i < 6; ++i) {
        scene.render();
      }

      // When using WebGL, this value is 8. When using the stub, this value is 4.
      expect(spy1.calls.count()).toBeLessThanOrEqual(8);
      expect(spy2.calls.count()).toEqual(4);

      box.show = false;
      floor.show = false;
    });

    it("does not receive shadows if fromLightSource is false", async function () {
      box.show = true;
      floorTranslucent.show = true;
      createCascadedShadowMap();
      scene.shadowMap.fromLightSource = false;

      // Render without shadows
      scene.shadowMap.enabled = false;
      let unshadowedColor;
      await renderAndCall(function (rgba) {
        unshadowedColor = rgba;
        expect(rgba).not.toEqual(backgroundColor);
      });

      // Render with shadows
      scene.shadowMap.enabled = true;
      await renderAndCall(function (rgba) {
        expect(rgba).not.toEqual(backgroundColor);
        expect(rgba).toEqual(unshadowedColor);
      });
    });

    it("tweaking shadow bias parameters works", async function () {
      box.show = true;
      floor.show = true;
      createCascadedShadowMap();

      // Render without shadows
      scene.shadowMap.enabled = false;
      let unshadowedColor;
      await renderAndCall(function (rgba) {
        unshadowedColor = rgba;
        expect(rgba).not.toEqual(backgroundColor);
      });

      // Render with shadows
      scene.shadowMap.enabled = true;
      let shadowedColor;
      await renderAndCall(function (rgba) {
        shadowedColor = rgba;
        expect(rgba).not.toEqual(backgroundColor);
        expect(rgba).not.toEqual(unshadowedColor);
      });

      scene.shadowMap._primitiveBias.polygonOffsetFactor = 1.2;
      scene.shadowMap._primitiveBias.polygonOffsetFactor = 4.1;
      scene.shadowMap._primitiveBias.normalOffsetScale = 2.1;
      scene.shadowMap._primitiveBias.normalShadingSmooth = 0.4;
      scene.shadowMap.debugCreateRenderStates();
      scene.shadowMap.dirty = true;
      await renderAndExpect(shadowedColor);

      scene.shadowMap._primitiveBias.normalOffset = false;
      scene.shadowMap._primitiveBias.normalShading = false;
      scene.shadowMap._primitiveBias.polygonOffset = false;
      scene.shadowMap.debugCreateRenderStates();
      scene.shadowMap.dirty = true;
      await renderAndExpect(shadowedColor);
    });

    it("destroys", function () {
      box.show = true;
      floor.show = true;
      createCascadedShadowMap();

      expect(scene.shadowMap.isDestroyed()).toEqual(false);
      scene.shadowMap.destroy();
      expect(scene.shadowMap.isDestroyed()).toEqual(true);
      scene.shadowMap = undefined;
    });
  },
  "WebGL",
);
