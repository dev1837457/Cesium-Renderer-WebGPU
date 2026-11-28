# `CustomShader` Documentation

Custom shader callbacks use WebGPU Shading Language (WGSL). Create the scene with `await Cesium.Viewer.create("cesiumContainer")` before adding models or tilesets.

## Constructor

```js
const customShader = new Cesium.CustomShader({
  // Any custom uniforms the user wants to add to the shader.
  // these can be changed at runtime via customShader.setUniform()
  uniforms: {
    u_time: {
      value: 0, // initial value
      type: Cesium.UniformType.FLOAT,
    },
    // Textures can be loaded from a URL, a Resource, or a TypedArray.
    // See the Uniforms section for more detail
    u_externalTexture: {
      value: new Cesium.TextureUniform({
        url: "http://example.com/image.png",
      }),
      type: Cesium.UniformType.SAMPLER_2D,
    },
  },
  // Custom varyings that will appear in the custom vertex and fragment shader
  // text.
  varyings: {
    v_customTexCoords: Cesium.VaryingType.VEC2,
  },
  // configure where in the fragment shader's materials/lighting pipeline the
  // custom shader goes. More on this below.
  mode: Cesium.CustomShaderMode.MODIFY_MATERIAL,
  // either PBR (physically-based rendering) or UNLIT depending on the desired
  // results.
  lightingModel: Cesium.LightingModel.PBR,
  // Force the shader to render as transparent, even if the primitive had
  // an opaque material
  translucencyMode: Cesium.CustomShaderTranslucencyMode.TRANSLUCENT,
  // Custom vertex shader. This is a function from model space -> model space.
  // VertexInput is documented below
  vertexShaderText: `
    // IMPORTANT: the function signature must use these parameter names. This
    // makes it easier for the runtime to generate the shader and make optimizations.
    fn vertexMain(vsInput: VertexInput, vsOutput: ptr<function, ModelVertexOutput>) {
        // code goes here. An empty body is a no-op.
    }
  `,
  // Custom fragment shader.
  // FragmentInput will be documented below
  // Regardless of the mode, this always takes in a material and modifies it in place.
  fragmentShaderText: `
    // IMPORTANT: the function signature must use these parameter names. This
    // makes it easier for the runtime to generate the shader and make optimizations.
    fn fragmentMain(fsInput: FragmentInput, material: ptr<function, ModelMaterial>) {
        // code goes here. e.g. to set the diffuse color to a translucent red:
        (*material).diffuse = vec3f(1.0, 0.0, 0.0);
        (*material).alpha = 0.5;
    }
  `,
});
```

## Applying A Custom Shader

Custom shaders can be applied to either 3D Tiles, a `Model`, or
a `VoxelPrimitive` as follows:

```js
const customShader = new Cesium.CustomShader(/* ... */);

// Applying to all tiles in a tileset.
const tileset = await Cesium.Cesium3DTileset.fromUrl(
  "http://example.com/tileset.json",
  {
    customShader: customShader,
  },
);
viewer.scene.primitives.add(tileset);

// Applying to a model directly
const model = await Cesium.Model.fromGltfAsync({
  gltf: "http://example.com/model.gltf",
  customShader: customShader,
});

// Applying to a VoxelPrimitive
const provider = await Cesium.Cesium3DTilesVoxelProvider.fromUrl(
  "http://example.com/tileset.json",
);
const voxelPrimitive = new Cesium.VoxelPrimitive({
  provider: provider,
  customShader: customShader,
});
```

Voxels and Gaussian Splats only support subsets of custom shader functionality. See [Using custom shaders for voxel rendering](#using-custom-shaders-for-voxel-rendering) and [Using custom shaders for Gaussian splat rendering](#using-custom-shaders-for-gaussian-splat-rendering).

## Uniforms

Access scalar, vector, and matrix uniforms through `customUniforms`. For example, read the value of `u_time` as `customUniforms.u_time`. Boolean values use integer storage. Compare them to zero to get WGSL booleans.

| UniformType  | WGSL type         | JS type          |
| ------------ | ----------------- | ---------------- |
| `FLOAT`      | `f32`             | `Number`         |
| `VEC2`       | `vec2f`           | `Cartesian2`     |
| `VEC3`       | `vec3f`           | `Cartesian3`     |
| `VEC4`       | `vec4f`           | `Cartesian4`     |
| `INT`        | `i32`             | `Number`         |
| `INT_VEC2`   | `vec2i`           | `Cartesian2`     |
| `INT_VEC3`   | `vec3i`           | `Cartesian3`     |
| `INT_VEC4`   | `vec4i`           | `Cartesian4`     |
| `BOOL`       | `u32`             | `Boolean`        |
| `BOOL_VEC2`  | `vec2u`           | `Cartesian2`     |
| `BOOL_VEC3`  | `vec3u`           | `Cartesian3`     |
| `BOOL_VEC4`  | `vec4u`           | `Cartesian4`     |
| `MAT2`       | `mat2x2f`         | `Matrix2`        |
| `MAT3`       | `mat3x3f`         | `Matrix3`        |
| `MAT4`       | `mat4x4f`         | `Matrix4`        |
| `SAMPLER_2D` | `texture_2d<f32>` | `TextureUniform` |

### Texture Uniforms

Texture uniforms have more options, which have been encapsulated in the
`TextureUniform` class. Textures can be loaded from a URL, a `Resource` or a
typed array. Here are some examples:

```js
const textureFromUrl = new Cesium.TextureUniform({
  url: "https://example.com/image.png",
});

const textureFromTypedArray = new Cesium.TextureUniform({
  typedArray: new Uint8Array([255, 0, 0, 255]),
  width: 1,
  height: 1,
  pixelFormat: Cesium.PixelFormat.RGBA,
  pixelDatatype: Cesium.PixelDatatype.UNSIGNED_BYTE,
});

// TextureUniform also provides options for controlling the sampler
const textureWithSampler = new Cesium.TextureUniform({
  url: "https://example.com/image.png",
  repeat: false,
  minificationFilter: Cesium.TextureMinificationFilter.NEAREST,
  magnificationFilter: Cesium.TextureMagnificationFilter.NEAREST,
});
```

A texture uniform such as `u_externalTexture` is available as a WGSL texture variable. Reference `u_externalTextureSampler` to make its sampler available, for example `textureSample(u_externalTexture, u_externalTextureSampler, uv)`.

## Varyings

Declare varyings in the `CustomShader` constructor. Cesium supplies storage for each named varying and transports it from the vertex callback to the fragment callback.

The user is responsible for assigning a value to this varying in
`vertexShaderText` and using it in `fragmentShaderText`. For example:

```js
const customShader = new Cesium.CustomShader({
  // Varying is declared here
  varyings: {
    v_selectedColor: Cesium.VaryingType.VEC4,
  },
  // User assigns the varying in the vertex shader
  vertexShaderText: `
    fn vertexMain(vsInput: VertexInput, vsOutput: ptr<function, ModelVertexOutput>) {
        let positiveX = step(0.0, (*vsOutput).positionMC.x);
        v_selectedColor = mix(
            vsInput.attributes.color_0,
            vsInput.attributes.color_1,
            positiveX,
        );
    }
  `,
  // User uses the varying in the fragment shader
  fragmentShaderText: `
    fn fragmentMain(fsInput: FragmentInput, material: ptr<function, ModelMaterial>) {
        (*material).diffuse = v_selectedColor.rgb;
    }
  `,
});
```

Custom Shaders supports the following varying types:

| VaryingType | WGSL type |
| ----------- | --------- |
| `FLOAT`     | `f32`     |
| `VEC2`      | `vec2f`   |
| `VEC3`      | `vec3f`   |
| `VEC4`      | `vec4f`   |
| `MAT2`      | `mat2x2f` |
| `MAT3`      | `mat3x3f` |
| `MAT4`      | `mat4x4f` |

## Custom Shader Modes

The custom fragment shader is configurable so it can go before/after materials or lighting. here's a summary of what
modes are available.

| Mode                        | Fragment shader pipeline              | Description                                                                            |
| --------------------------- | ------------------------------------- | -------------------------------------------------------------------------------------- |
| `MODIFY_MATERIAL` (default) | material -> custom shader -> lighting | The custom shader modifies the results of the material stage                           |
| `REPLACE_MATERIAL`          | custom shader -> lighting             | Don't run the material stage at all, but procedurally generate it in the custom shader |

In the above, "material" does preprocessing of textures, resulting in a `czm_modelMaterial`. This is mostly relevant for PBR, but even for UNLIT, the base color texture is handled.

## `VertexInput` struct

Cesium generates a WGSL struct with the attributes, feature IDs, and metadata read by the vertex callback.

```wgsl
struct VertexInput {
    // Processed attributes. See the Attributes Struct section below.
    attributes: Attributes,
    // Feature IDs/Batch IDs. See the FeatureIds Struct section below.
    featureIds: FeatureIds,
    // Metadata properties. See the Metadata Struct section below.
    metadata: Metadata,
    // Metadata class properties. See the MetadataClass Struct section below.
    metadataClass: MetadataClass,
    // Metadata statistics. See the Metadata Statistics Struct section below
    metadataStatistics: MetadataStatistics,
}
```

## `FragmentInput` struct

This struct is similar to `VertexInput`, but there are a few more automatic
variables for positions in various coordinate spaces.

```wgsl
struct FragmentInput {
    // Processed attribute values. See the Attributes Struct section below.
    attributes: Attributes,
    // Feature IDs/Batch IDs. See the FeatureIds Struct section below.
    featureIds: FeatureIds,
    // Metadata properties. See the Metadata Struct section below.
    metadata: Metadata,
    // Metadata class properties. See the MetadataClass Struct section below.
    metadataClass: MetadataClass,
    // Metadata statistics. See the Metadata Statistics Struct section below
    metadataStatistics: MetadataStatistics,
}
```

## `Attributes` Struct

The `Attributes` struct is dynamically generated given the variables used in
the custom shader and the attributes available in the primitive to render.

For example, if the user uses `fsInput.attributes.texCoord_0` in the shader,
the runtime will generate the code needed to supply this value from the
attribute `TEXCOORD_0` in the model (where available)

If a primitive does not have the attributes necessary to satisfy the custom
shader, a default value will be inferred where possible so the shader still
compiles. Otherwise, the custom vertex/fragment shader portion will be disabled
for that primitive.

The full list of built-in attributes are as follows. Some attributes have a set
index, which is one of `0, 1, 2, ...` (e.g. `texCoord_0`), these are denoted
with an `N`.

| Corresponding Attribute in Model | variable in shader | Type    | Available in Vertex Shader? | Available in Fragment Shader? | Description                                                                                                                                                               |
| -------------------------------- | ------------------ | ------- | --------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POSITION`                       | `positionMC`       | `vec3f` | Yes                         | Yes                           | Position in model coordinates                                                                                                                                             |
| `POSITION`                       | `positionWC`       | `vec3f` | No                          | Yes                           | Position in world coordinates (WGS84 ECEF `(x, y, z)`). Low precision.                                                                                                    |
| `POSITION`                       | `positionEC`       | `vec3f` | No                          | Yes                           | Position in eye coordinates.                                                                                                                                              |
| `NORMAL`                         | `normalMC`         | `vec3f` | Yes                         | No                            | Unit-length normal vector in model coordinates. Only available in the vertex shader                                                                                       |
| `NORMAL`                         | `normalEC`         | `vec3f` | No                          | Yes                           | Unit-length normal vector in eye coordinates. Only available in the fragment shader                                                                                       |
| `TANGENT`                        | `tangentMC`        | `vec3f` | Yes                         | No                            | Unit-length tangent vector in model coordinates. This is always a `vec3f`. For models that provide a `w` component, that is removed after computing the bitangent vector. |
| `TANGENT`                        | `tangentEC`        | `vec3f` | No                          | Yes                           | Unit-length tangent vector in eye coordinates. This is always a `vec3f`. For models that provide a `w` component, that is removed after computing the bitangent vector.   |
| `NORMAL` & `TANGENT`             | `bitangentMC`      | `vec3f` | Yes                         | No                            | Unit-length bitangent vector in model coordinates. Only available when both normal and tangent vectors are available.                                                     |
| `NORMAL` & `TANGENT`             | `bitangentEC`      | `vec3f` | No                          | Yes                           | Unit-length bitangent vector in eye coordinates. Only available when both normal and tangent vectors are available.                                                       |
| `TEXCOORD_N`                     | `texCoord_N`       | `vec2f` | Yes                         | Yes                           | `N`-th set of texture coordinates.                                                                                                                                        |
| `COLOR_N`                        | `color_N`          | `vec4f` | Yes                         | Yes                           | `N`-th set of vertex colors. This is always a `vec4f`; if the model does not specify an alpha value, it is assumed to be 1.                                               |
| `JOINTS_N`                       | `joints_N`         | `vec4i` | Yes                         | Yes                           | `N`-th set of joint indices                                                                                                                                               |
| `WEIGHTS_N`                      | `weights_N`        | `vec4f` | Yes                         | Yes                           | `N`-th set of weights                                                                                                                                                     |

Custom attributes are also available, though they are renamed to use lowercase
letters and underscores. For example, an attribute called `_SURFACE_TEMPERATURE`
in the model would become `fsInput.attributes.surface_temperature` in the shader.

## `FeatureIds` struct

This struct is dynamically generated to gather all the various feature IDs into
a single collection, regardless of whether the value came from an attribute,
texture or varying.

Feature IDs use WGSL `i32`.

### 3D Tiles 1.0 Batch IDs

In 3D Tiles 1.0, the same concept of identifying features within a primitive
was called `BATCH_ID` or the legacy `_BATCHID`. These batch IDs are renamed
to a single feature ID, always with index 0:

- `vsInput.featureIds.featureId_0` (Vertex shader)
- `fsInput.featureIds.featureId_0` (Fragment shader)

### `EXT_mesh_features`/`EXT_instance_features` Feature IDs

When the glTF extensions `EXT_mesh_features` or `EXT_instance_features` are used,
feature IDs appear in two places:

1. Any glTF primitive can have a `featureIds` array. The `featureIds` array may
   contain feature ID attributes, implicit feature ID attributes, and/or feature
   ID textures. Regardless of the type of feature IDs, they all appear in the
   custom shader as `(vsInput|fsInput).featureIds.featureId_N` where `N` is the
   index of the feature IDs in the `featureIds` array.
2. Any glTF node with the `EXT_mesh_gpu_instancing` and `EXT_instance_features` may
   define feature IDs. These may be feature ID attributes or implicit feature ID
   attributes, but not feature ID textures. These will appear in the custom
   shader as `(vsInput|fsInput).featureIds.instanceFeatureId_N` where `N` is the
   index of the feature IDs in the `featureIds` array.

Furthermore, feature ID textures are only supported in the fragment shader.

If a set of feature IDs includes a `label` property (new in `EXT_mesh_features`),
that label will be available as an alias. For example, if `label: "alias"`, then
`(vsInput|fsInput).featureIds.alias` would be available in the shader along
with `featureId_N`.

For example, suppose we had a glTF primitive with the following feature IDs:

```jsonc
"nodes": [
  {
    "mesh": 0
    "extensions": {
      "EXT_mesh_gpu_instancing": {
        "attributes": {
          "TRANSLATION": 3,
          "_FEATURE_ID_0": 4
        }
      },
      "EXT_instance_features": {
        "featureIds": [
          {
            // Default feature IDs (instance ID)
            //
            // Vertex Shader:
            //   vsInput.featureIds.instanceFeatureId_0 OR
            //   vsInput.featureIds.perInstance
            // Fragment Shader:
            //   fsInput.featureIds.instanceFeatureId_0 OR
            //   fsInput.featureIds.perInstance
            "label": "perInstance",
            "propertyTable": 0
          },
          {
            // Feature ID attribute. This corresponds to _FEATURE_ID_0 from the
            // instancing extension above. Note that this is
            // labeled as instanceFeatureId_1 since it is the second feature ID
            // set in the featureIds array
            //
            // Vertex Shader: vsInput.featureIds.instanceFeatureId_1
            // Fragment Shader: fsInput.featureIds.instanceFeatureId_1
            //
            // Since there is no label field, instanceFeatureId_1 must be used.
            "propertyTable": 1,
            "attribute": 0
          },
        ]
      }
    }
  }
],
"meshes": [
  {
    "primitives": [
      {
        "attributes": {
          "POSITION": 0,
          "_FEATURE_ID_0": 1,
          "_FEATURE_ID_1": 2
        },
        "extensions": {
          "EXT_mesh_features": {
            "featureIds": [
              {
                // Feature ID Texture
                //
                // Vertex Shader: (Not supported)
                // Fragment Shader:
                //   fsInput.featureIds.featureId_0 OR
                //   fsInput.featureIds.texture
                "label": "texture",
                "propertyTable": 2,
                "index": 0,
                "texCoord": 0,
                "channel": 0
              },
              {
                // Default Feature IDs (vertex ID)
                //
                // Vertex Shader:
                //   vsInput.featureIds.featureId_1 OR
                //   vsInput.featureIds.perVertex
                // Fragment Shader:
                //   fsInput.featureIds.featureId_1 OR
                //   fsInput.featureIds.perVertex
                "label": "perVertex",
                "propertyTable": 3,
              },
              {
                // Feature ID Attribute (_FEATURE_ID_0). Note that this
                // is labeled featureId_2 for its index in the featureIds
                // array
                //
                // Vertex Shader: vsInput.featureIds.featureId_2
                // Fragment Shader: fsInput.featureIds.featureId_2
                //
                // Since there is no label, featureId_2 must be used.
                "propertyTable": 4,
                "attribute": 0
              },
              {
                // Feature ID Attribute (_FEATURE_ID_1). Note that this
                // is labeled featureId_3 for its index in the featureIds
                // array
                //
                // Vertex Shader: vsInput.featureIds.featureId_3
                // Fragment Shader: fsInput.featureIds.featureId_3
                "propertyTable": 5,
                "attribute": 1
              }
            ]
          }
        }
      },
    ]
  }
]
```

### Legacy `EXT_feature_metadata` Feature IDs

`EXT_feature_metadata` was an earlier draft of `EXT_mesh_features`. Though
the feature ID concepts have not changed much, the JSON structure is a little
different. In the older extension, `featureIdAttributes` and `featureIdTextures`
were stored separately. In this CesiumJS implementation, the feature attributes
and feature textures are concatenated into one list, essentially
`featureIds = featureIdAttributes.concat(featureIdTextures)`. Besides this
difference in the extension JSON, the feature ID sets are labeled the same
way as `EXT_mesh_features`, i.e.

- `(vsInput|fsInput).featureIds.featureId_N` corresponds to the `N`-th feature
  ID set from the combined `featureIds` array from each primitive.
- `(vsInput|fsInput).featureIds.instanceFeatureId_N` corresponds to the `N`-th
  feature ID set from the `featureIds` array from the node with the
  `EXT_mesh_gpu_instancing` extension.

For comparison, here is the same example as in the previous section, translated
to the `EXT_feature_metadata` extension:

```jsonc
"nodes": [
  {
    "mesh": 0,
    "extensions": {
      "EXT_mesh_gpu_instancing": {
        "attributes": {
          "TRANSLATION": 3,
          "_FEATURE_ID_0": 4
        },
        "extensions": {
          "EXT_feature_metadata": {
            "featureIdAttributes": [
              {
                // Feature ID attribute from implicit range
                //
                // Vertex Shader: vsInput.featureIds.instanceFeatureId_0
                // Fragment Shader: fsInput.featureIds.instanceFeatureId_0
                "featureTable": "perInstanceTable",
                "featureIds": {
                  "constant": 0,
                  "divisor": 1
                }
              },
              {
                // Feature ID attribute. This corresponds to _FEATURE_ID_0 from the
                // instancing extension above. Note that this is
                // labeled as instanceFeatureId_1 since it is the second feature ID
                // set in the featureIds array
                //
                // Vertex Shader: vsInput.featureIds.instanceFeatureId_1
                // Fragment Shader: fsInput.featureIds.instanceFeatureId_1
                "featureTable": "perInstanceGroupTable",
                "featureIds": {
                  "attribute": "_FEATURE_ID_0"
                }
              }
            ],
          }
        }
      }
    }
  }
],
"meshes": [
  {
    "primitives": [
      {
        "attributes": {
          "POSITION": 0,
          "_FEATURE_ID_0": 1,
          "_FEATURE_ID_1": 2
        },
        "extensions": {
          "EXT_feature_metadata": {
            "featureIdAttributes": [
              {
                // Implicit Feature ID attribute
                //
                // Vertex Shader: vsInput.featureIds.featureId_0
                // Fragment Shader: fsInput.featureIds.featureId_0
                "featureTable": "perFaceTable",
                "featureIds": {
                  "constant": 0,
                  "divisor": 3
                }
              },
              {
                // Feature ID Attribute (_FEATURE_ID_0). Note that this
                // is labeled featureId_1 for its index in the featureIds
                // array
                //
                // Vertex Shader: vsInput.featureIds.featureId_1
                // Fragment Shader: fsInput.featureIds.featureId_1
                "featureTable": "perFeatureTable",
                "featureIds": {
                  "attribute": "_FEATURE_ID_0"
                }
              },
              {
                // Feature ID Attribute (_FEATURE_ID_1). Note that this
                // is labeled featureId_2 for its index in the featureIds
                // array
                //
                // Vertex Shader: vsInput.featureIds.featureId_2
                // Fragment Shader: fsInput.featureIds.featureId_2
                "featureTable": "otherFeatureTable",
                "featureIds": {
                  "attribute": "_FEATURE_ID_1"
                }
              }
            ],
            "featureIdTextures": [
              {
                // Feature ID Texture. Note that this is labeled featureId_3
                // since the list of feature ID textures is concatenated to the
                // list of feature ID attributes
                //
                // Vertex Shader: (Not supported)
                // Fragment Shader: fsInput.featureIds.featureId_3
                "featureTable": "perTexelTable",
                "featureIds": {
                  "texture": {
                    "texCoord": 0,
                    "index": 0
                  },
                  "channels": "r"
                }
              }
            ]
          }
        }
      },
    ]
  }
]
```

## `Metadata` struct

This struct contains the relevant metadata properties accessible to the
model from the
[`EXT_structural_metadata`](https://github.com/CesiumGS/glTF/tree/3d-tiles-next/extensions/2.0/Vendor/EXT_structural_metadata)
glTF extension (or the older
[`EXT_feature_metadata`](https://github.com/CesiumGS/glTF/tree/3d-tiles-next/extensions/2.0/Vendor/EXT_feature_metadata) extension).

The following types of metadata are currently supported:

- property attributes from the `EXT_structural_metadata` glTF extension.
- property textures from the `EXT_structural_metadata` glTF extension.
- property tables from the `EXT_structural_metadata` glTF extension.

The GPU supports numeric properties using scalar and vector values. Property
textures are available in the fragment shader, and table properties follow
the shader stages of their feature ID source. Packed values must fit in four
bytes per texel. Single-component 64-bit table properties are downcast to
32-bit values. Strings, booleans, matrices, and variable-length arrays are
available through the CPU metadata APIs.

Regardless of the source of metadata, the properties are collected into a single
struct by property ID. Consider the following metadata class:

```jsonc
"schema": {
  "classes": {
    "wall": {
      "properties": {
        "temperature": {
          "name": "Surface Temperature",
          "type": "SCALAR",
          "componentType": "FLOAT32"
        }
      }
    }
  }
}
```

This will show up in the shader as the struct field as follows:

```wgsl
struct Metadata {
  temperature: f32,
}
```

Now the temperature can be accessed as `vsInput.metadata.temperature` or
`fsInput.metadata.temperature`.

### Normalized values

If the class property specifies `normalized: true`, the property will appear
in the shader as the appropriate floating point type (e.g. `f32` or `vec3f`).
All components will be between the range of `[0, 1]` (unsigned) or `[-1, 1]`
(signed).

For example,

```jsonc
"schema": {
  "classes": {
    "wall": {
      "properties": {
        // damage normalized between 0.0 and 1.0 though stored as a UINT8 in
        // the glTF
        "damageAmount": {
          "name": "Wall damage (normalized)",
          "type": "SCALAR",
          "componentType": "UINT32",
          "normalized": true
        }
      }
    }
  }
}
```

This will appear as a `f32` value from 0.0 to 1.0, accessible via
`(vsInput|fsInput).metadata.damageAmount`

### Offset and scale

If the property provides an `offset` or `scale`, this is automatically applied
after normalization (when applicable). This is useful to pre-scale values into
a convenient range.

For example, consider taking a normalized temperature value and automatically
converting this to Celsius or Fahrenheit:

```jsonc
"schema": {
  "classes": {
    "wall": {
      "properties": {
        // scaled to the range [0, 100] in °C
        "temperatureCelsius": {
          "name": "Temperature (°C)",
          "type": "SCALAR",
          "componentType": "UINT32",
          "normalized": true,
          // offset defaults to 0, scale defaults to 1
          "scale": 100
        },
        // scaled/shifted to the range [32, 212] in °F
        "temperatureFahrenheit": {
          "name": "Temperature (°C)",
          "type": "SCALAR",
          "componentType": "UINT32",
          "normalized": true,
          "offset": 32,
          "scale": 180
        }
      }
    }
  }
}
```

In the shader, `(vsInput|fsInput).metadata.temperatureCelsius` will be a `f32`
with a value between 0.0 and 100.0, while
`(vsInput|fsInput).metadata.temperatureFahrenheit` will be a `f32` with a
range of `[32.0, 212.0]`.

### Property ID Sanitization

Cesium uses the same property names across shader stages and applies the following rules.

1. Replace all sequences of non-alphanumeric characters with a single `_`.
2. Remove the legacy `gl_` prefix if present.
3. If the identifier begins with a digit (`[0-9]`), prefix with an `_`

Here are a couple examples of property ID and the resulting variable name in
the custom shader in the `(vsInput|fsInput).metadata` struct:

- `temperature ℃` -> `metadata.temperature_`
- `custom__property` -> `metadata.custom_property`
- `gl_customProperty` -> `metadata.customProperty`
- `12345` -> `metadata._12345`
- `gl_12345` -> `metadata._12345`

If the above results in an empty string or a name collision with other
property IDs, the behavior is undefined. For example:

- `✖️✖️✖️` maps to the empty string, so the behavior is undefined.
- Two properties with names `temperature ℃` and `temperature ℉` would both
  map to `metadata.temperature`, so the behavior is undefined

When using the Point Cloud (`.pnts`) format, per-point properties are transcoded
as property attributes. These property IDs follow the same convention.

## `MetadataClass` struct

This struct contains constants for each metadata property, as defined
in the class schema.

Regardless of the source of metadata, the properties are collected into a single
struct by property ID. Consider the following metadata class:

```json
"schema": {
  "classes": {
    "wall": {
      "properties": {
        "temperature": {
          "name": "Surface Temperature",
          "type": "SCALAR",
          "componentType": "FLOAT32",
          "noData": -9999.0,
          "default": 72.0,
          "min": -40.0,
          "max": 500.0,
        }
      }
    }
  }
}
```

This will show up in the shader in the struct field as follows:

```wgsl
struct floatMetadataClass {
  noData: f32,
  defaultValue: f32,
  minValue: f32,
  maxValue: f32,
}
struct MetadataClass {
  temperature: floatMetadataClass,
}
```

The sub-struct for each property will be chosen such that the individual properties
(such as `noData` and `defaultValue`) will have the same type as the actual values of the
property.

Now the noData and default values can be accessed as follows in the vertex shader:

```wgsl
let noData = vsInput.metadataClass.temperature.noData;            // == -9999.0
let defaultTemp = vsInput.metadataClass.temperature.defaultValue; // == 72.0
let minTemp = vsInput.metadataClass.temperature.minValue;         // == -40.0
let maxTemp = vsInput.metadataClass.temperature.maxValue;         // == 500.0
```

or similarly from the `fsInput` struct in the fragment shader.

## `MetadataStatistics` struct

If the model was loaded from a [3D Tiles tileset](https://github.com/CesiumGS/3d-tiles/tree/main/specification), it may have statistics defined in the `statistics` property of the tileset.json. These will be available in a Custom Shader from the `MetadataStatistics` struct.

### Organization

Regardless of the source of the metadata, the properties are collected into a single source by property ID. Consider the following metadata class:

```json
  "statistics": {
    "classes": {
      "exampleMetadataClass": {
        "count": 29338,
        "properties": {
          "intensity": {
            "min": 0.0,
            "max": 0.6333333849906921,
            "mean": 0.28973701532415364,
            "median": 0.25416669249534607,
            "standardDeviation": 0.18222664489583626,
            "variance": 0.03320655011,
            "sum": 8500.30455558002,
          },
          "classification": {
            "occurrences": {
              "MediumVegetation": 6876,
              "Buildings": 22462
            }
          }
        }
      }
    }
  }
```

This will show up in the shader in the struct field as follows:

```wgsl
struct floatMetadataStatistics {
  minValue: f32,
  maxValue: f32,
  mean: f32,
  median: f32,
  standardDeviation: f32,
  variance: f32,
  sum: f32,
}
struct MetadataStatistics {
  intensity: floatMetadataStatistics,
}
```

The statistics values can be accessed from within the vertex shader as follows:

```wgsl
let minValue = vsInput.metadataStatistics.intensity.minValue;
let mean = vsInput.metadataStatistics.intensity.mean;
```

or similarly from the `fsInput` struct in the fragment shader.

### Types

For `SCALAR`, `VECN`, and `MATN` type properties, the statistics struct fields `minValue`, `maxValue`, `median`, and `sum` will be declared with the same type as the metadata property they describe. The fields `mean`, `standardDeviation`, and `variance` are declared with a type of the same dimension as the metadata property, but with floating-point components.

For `ENUM` type metadata, the statistics struct for that property should contain an `occurrence` field, but this field is not yet implemented.

## `ModelVertexOutput` struct

Access the writable output through `(*vsOutput)` in `vertexMain`.

This struct contains the output of the custom vertex shader. This includes:

- `positionMC` - The vertex position in model space coordinates. This struct
  field can be used e.g. to perturb or animate vertices. It is initialized to
  `vsInput.attributes.positionMC`. The custom shader may modify this, and the
  result is used to compute the vertex clip position.
- `pointSize` sets the point diameter in pixels and overrides the point size style for point-cloud quads. Read `fsInput.attributes.pointCoord` for the fragment position within the point sprite.

> **Implementation Note**: `positionMC` does not modify the primitive's bounding
> sphere. If vertices are moved outside the bounding sphere, the primitive may
> be unintentionally culled depending on the view frustum.

## `ModelMaterial` struct

Access the material through `(*material)` in `fragmentMain`. The [WGSL declaration](../../packages/engine/Source/Shaders/WebGPU/Model.wgsl) lists the color, alpha, normal, and physically based rendering fields.

This struct serves as the basic input/output of the fragment shader pipeline stages. For example:

- the material stage produces a material
- the lighting stage takes in a material, computes lighting, and stores the result into `material.diffuse`
- Custom shaders (regardless of where in the pipeline it is) takes in a material (even if it's a material with default values) and modifies this.

### Material color space

Material colors (such as `material.diffuse`) are always in linear color space,
even when `lightingModel` is `LightingModel.UNLIT`.

When `scene.highDynamicRange` is `false`, the final computed color
(after custom shaders and lighting) is converted to `sRGB`.

## Using custom shaders for voxel rendering

Voxel rendering uses a subset of custom shader functionality.

The supplied shader is executed in the fragment shader _only_. (If a `vertexShaderText` is supplied, it will be ignored.)
The supplied fragment shader is executed at each step of the raymarching through the voxel.
The final rendered color at a given pixel will be an alpha-blended composition of the shader executions at all steps along the ray.

The `FragmentInput` struct in a voxel shader has some differences with other custom shaders:

- `Attributes`: Only `positionEC` and `normalEC` properties are supported.
- `FeatureIds` is not present in voxel shaders.
- `Metadata` is fully supported.
- `MetadataClass` is not present.
- `MetadataStatistics`: The only supported statistics are `min` and `max`.

## Using custom shaders for Gaussian splat rendering

Gaussian splat tilesets (using the `KHR_gaussian_splatting` glTF extension) support a subset of custom shader functionality. The custom shader is set on the tileset, as with other 3D Tiles:

```js
tileset.customShader = new Cesium.CustomShader({
  uniforms: {
    u_tint: {
      type: Cesium.UniformType.VEC3,
      value: new Cesium.Cartesian3(1.0, 0.5, 0.5),
    },
  },
  fragmentShaderText: `
    fn fragmentMain(fsInput: FragmentInput, material: ptr<function, ModelMaterial>) {
      (*material).diffuse *= customUniforms.u_tint;
      // Hide the splats of the feature with ID 0
      if fsInput.attributes.featureId_0 == 0 {
        (*material).alpha = 0.0;
      }
    }
  `,
});
```

The supplied shader is executed in the fragment shader _only_. If a `vertexShaderText` is supplied, it will be ignored. Splat positions, scales and rotations are decoded and projected by a built-in vertex shader, and each splat is drawn as a camera-facing quad. The fragment shader is then executed for every fragment of that quad that lies within the Gaussian footprint of the splat.

Since there is no custom vertex shader, `varyings` are not supported. Uniforms, including texture uniforms, are supported.

The `FragmentInput` struct for Gaussian splats only contains an `Attributes` struct, with the following properties:

| Attribute                     | Type    | Description                                                                                                                                                                                                           |
| ----------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `positionEC`                  | `vec3f` | Position of the splat center in eye coordinates.                                                                                                                                                                      |
| `positionMC`                  | `vec3f` | Position of the splat center in model coordinates.                                                                                                                                                                    |
| `positionWC`                  | `vec3f` | Same position in world coordinates (ECEF).                                                                                                                                                                            |
| `normalEC`                    | `vec3f` | Always `vec3f(0.0, 0.0, 1.0)`: splats have no surface normal, so the quad is treated as facing the camera.                                                                                                            |
| `color_0`                     | `vec4f` | Color of the splat at this fragment, not premultiplied. `rgb` includes the view-dependent spherical harmonics contribution, if present. `a` is the splat opacity multiplied by the Gaussian falloff at this fragment. |
| `featureId_0`...`featureId_3` | `i32`   | Per-splat feature IDs from `EXT_mesh_features`, one field per feature ID set. At most 4 sets are supported; additional sets are ignored. `featureId_0` is `0` when the tileset has no feature IDs.                    |

`FeatureIds`, `Metadata`, `MetadataClass` and `MetadataStatistics` are not present in Gaussian splat shaders. Feature IDs are accessed through `fsInput.attributes.featureId_N` rather than `fsInput.featureIds`.

The `material` passed to `fragmentMain` is initialized with the splat color: `material.diffuse` is `color_0.rgb` and `material.alpha` is `color_0.a`. Gaussian splats blend the sum of `(*material).diffuse` and `(*material).emissive` using `(*material).alpha`. The `mode` and `lightingModel` options apply to mesh materials.

The `translucencyMode` option controls how splats are blended:

- `CustomShaderTranslucencyMode.INHERIT` (default): splats are sorted and blended in the Gaussian splat pass, as without a custom shader.
- `CustomShaderTranslucencyMode.OPAQUE`: splats are rendered in the 3D Tiles pass with blending disabled and depth writes enabled.
- `CustomShaderTranslucencyMode.TRANSLUCENT`: splats are rendered in the translucent pass with pre-multiplied alpha blending.
