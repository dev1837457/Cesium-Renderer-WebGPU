import { ShaderBuilder, ShaderDestination } from "../../index.js";

describe("Renderer/ShaderBuilder", function () {
  function checkVertexShader(sources, expectedDefines, expectedSources) {
    expect(sources.vertexShaderSource.defines).toEqual(expectedDefines);
    expect(sources.vertexShaderSource.sources).toEqual([
      expectedSources.join("\n"),
    ]);
  }

  function checkFragmentShader(sources, expectedDefines, expectedSources) {
    expect(sources.fragmentShaderSource.defines).toEqual(expectedDefines);
    expect(sources.fragmentShaderSource.sources).toEqual([
      expectedSources.join("\n"),
    ]);
  }

  it("creates an empty shader by default", function () {
    const shaderBuilder = new ShaderBuilder();
    const sources = shaderBuilder.buildShaderSources();
    checkVertexShader(sources, [], []);
    checkFragmentShader(sources, [], []);
  });

  it("addDefine throws for undefined identifier", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addDefine(undefined);
    }).toThrowDeveloperError();
  });

  it("addDefine throws for invalid identifier", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addDefine(42);
    }).toThrowDeveloperError();
  });

  it("addDefine defines macros without values", function () {
    const shaderBuilder = new ShaderBuilder();
    shaderBuilder.addDefine("USE_SHADOWS");
    const sources = shaderBuilder.buildShaderSources();
    checkVertexShader(sources, ["USE_SHADOWS"], []);
    checkFragmentShader(sources, ["USE_SHADOWS"], []);
  });

  it("addDefine defines macros with values", function () {
    const shaderBuilder = new ShaderBuilder();
    shaderBuilder.addDefine("PI", 3.1415);
    const sources = shaderBuilder.buildShaderSources();
    checkVertexShader(sources, ["PI 3.1415"], []);
    checkFragmentShader(sources, ["PI 3.1415"], []);
  });

  it("addDefine puts the define in the destination shader(s)", function () {
    const shaderBuilder = new ShaderBuilder();
    shaderBuilder.addDefine("POINT_SIZE", 2, ShaderDestination.VERTEX);
    shaderBuilder.addDefine("PI", 3.1415, ShaderDestination.FRAGMENT);
    shaderBuilder.addDefine("USE_FRAGMENT_SHADING", 1, ShaderDestination.BOTH);
    const sources = shaderBuilder.buildShaderSources();
    checkVertexShader(sources, ["POINT_SIZE 2", "USE_FRAGMENT_SHADING 1"], []);
    checkFragmentShader(sources, ["PI 3.1415", "USE_FRAGMENT_SHADING 1"], []);
  });

  it("addDefine defaults to both shaders", function () {
    const shaderBuilder = new ShaderBuilder();
    shaderBuilder.addDefine("PI", 3.1415);
    const sources = shaderBuilder.buildShaderSources();
    checkVertexShader(sources, ["PI 3.1415"], []);
    checkFragmentShader(sources, ["PI 3.1415"], []);
  });

  it("addStruct throws for undefined structId", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addStruct(
        undefined,
        "TestStruct",
        ShaderDestination.FRAGMENT,
      );
    }).toThrowDeveloperError();
  });

  it("addStruct throws for invalid structId", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addStruct(
        {},
        "TestStruct",
        ShaderDestination.FRAGMENT,
      );
    }).toThrowDeveloperError();
  });

  it("addStruct throws for undefined structName", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addStruct(
        "testStruct",
        undefined,
        ShaderDestination.FRAGMENT,
      );
    }).toThrowDeveloperError();
  });

  it("addStruct throws for invalid structId", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addStruct(
        "testStruct",
        {},
        ShaderDestination.FRAGMENT,
      );
    }).toThrowDeveloperError();
  });

  it("addStruct throws for undefined destination", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addStruct("testStruct", "TestStruct", undefined);
    }).toThrowDeveloperError();
  });

  it("addStruct throws for invalid structId", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addStruct("testStruct", "TestStruct", "vertex");
    }).toThrowDeveloperError();
  });

  it("addStruct adds a struct to the shader", function () {
    const shaderBuilder = new ShaderBuilder();
    shaderBuilder.addStruct("structVS", "TestStruct", ShaderDestination.VERTEX);
    shaderBuilder.addStruct(
      "structFS",
      "TestStruct",
      ShaderDestination.FRAGMENT,
    );

    const sources = shaderBuilder.buildShaderSources();
    checkVertexShader(
      sources,
      [],
      ["struct TestStruct", "{", "    float _empty;", "};"],
    );
    checkFragmentShader(
      sources,
      [],
      ["struct TestStruct", "{", "    float _empty;", "};"],
    );
  });

  it("addStructField throws for undefined structId", function () {
    const shaderBuilder = new ShaderBuilder();
    shaderBuilder.addStruct("structVS", "TestStruct", ShaderDestination.VERTEX);
    expect(function () {
      return shaderBuilder.addStructField(undefined, "vec3", "positionMC");
    }).toThrowDeveloperError();
  });

  it("addStructField throws for invalid structId", function () {
    const shaderBuilder = new ShaderBuilder();
    shaderBuilder.addStruct("structVS", "TestStruct", ShaderDestination.VERTEX);
    expect(function () {
      return shaderBuilder.addStructField(-1, "vec3", "positionMC");
    }).toThrowDeveloperError();
  });

  it("addStructField throws for undefined type", function () {
    const shaderBuilder = new ShaderBuilder();
    shaderBuilder.addStruct("structVS", "TestStruct", ShaderDestination.VERTEX);
    expect(function () {
      return shaderBuilder.addStructField("structVS", undefined, "positionMC");
    }).toThrowDeveloperError();
  });

  it("addStructField throws for invalid type", function () {
    const shaderBuilder = new ShaderBuilder();
    shaderBuilder.addStruct("structVS", "TestStruct", ShaderDestination.VERTEX);
    expect(function () {
      return shaderBuilder.addStructField("structVS", -1, "positionMC");
    }).toThrowDeveloperError();
  });

  it("addStructField throws for undefined identifier", function () {
    const shaderBuilder = new ShaderBuilder();
    shaderBuilder.addStruct("structVS", "TestStruct", ShaderDestination.VERTEX);
    expect(function () {
      return shaderBuilder.addStructField("structVS", "vec3", undefined);
    }).toThrowDeveloperError();
  });

  it("addStructField throws for invalid identifier", function () {
    const shaderBuilder = new ShaderBuilder();
    shaderBuilder.addStruct("structVS", "TestStruct", ShaderDestination.VERTEX);
    expect(function () {
      return shaderBuilder.addStructField("structVS", "vec3", -1);
    }).toThrowDeveloperError();
  });

  it("addStructField adds a struct field to the shader", function () {
    const shaderBuilder = new ShaderBuilder();
    shaderBuilder.addStruct("structVS", "TestStruct", ShaderDestination.VERTEX);
    shaderBuilder.addStruct(
      "structFS",
      "TestStruct",
      ShaderDestination.FRAGMENT,
    );

    shaderBuilder.addStructField("structVS", "vec3", "positionMC");
    shaderBuilder.addStructField("structFS", "vec3", "positionMC");
    shaderBuilder.addStructField("structFS", "float", "temperature");

    const sources = shaderBuilder.buildShaderSources();
    checkVertexShader(
      sources,
      [],
      ["struct TestStruct", "{", "    vec3 positionMC;", "};"],
    );
    checkFragmentShader(
      sources,
      [],
      [
        "struct TestStruct",
        "{",
        "    vec3 positionMC;",
        "    float temperature;",
        "};",
      ],
    );
  });

  const signature = "float circleMask(float radius)";
  it("addFunction throws for undefined functionName", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addFunction(
        undefined,
        signature,
        ShaderDestination.FRAGMENT,
      );
    }).toThrowDeveloperError();
  });

  it("addFunction throws for invalid functionName", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addFunction(
        {},
        signature,
        ShaderDestination.FRAGMENT,
      );
    }).toThrowDeveloperError();
  });

  it("addFunction throws for undefined signature", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addFunction(
        "testFunction",
        undefined,
        ShaderDestination.FRAGMENT,
      );
    }).toThrowDeveloperError();
  });

  it("addFunction throws for invalid signature", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addFunction(
        "testFunction",
        -1,
        ShaderDestination.FRAGMENT,
      );
    }).toThrowDeveloperError();
  });

  it("addFunction throws for undefined destination", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addFunction("testFunction", signature, undefined);
    }).toThrowDeveloperError();
  });

  it("addFunction throws for invalid structId", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addFunction("testFunction", signature, "fragment");
    }).toThrowDeveloperError();
  });

  it("addFunction adds a struct to the shader", function () {
    const shaderBuilder = new ShaderBuilder();
    shaderBuilder.addFunction(
      "testFunctionVS",
      signature,
      ShaderDestination.VERTEX,
    );
    shaderBuilder.addFunction(
      "testFunctionFS",
      signature,
      ShaderDestination.FRAGMENT,
    );

    const sources = shaderBuilder.buildShaderSources();
    checkVertexShader(sources, [], [signature, "{", "}"]);
    checkFragmentShader(sources, [], [signature, "{", "}"]);
  });

  it("addFunctionLines throws for undefined functionName", function () {
    const shaderBuilder = new ShaderBuilder();
    shaderBuilder.addFunction(
      "testFunctionVS",
      signature,
      ShaderDestination.VERTEX,
    );
    expect(function () {
      return shaderBuilder.addFunctionLines(undefined, "return 1.0;");
    }).toThrowDeveloperError();
  });

  it("addFunctionLines throws for invalid functionName", function () {
    const shaderBuilder = new ShaderBuilder();
    shaderBuilder.addFunction(
      "testFunctionVS",
      signature,
      ShaderDestination.VERTEX,
    );
    expect(function () {
      return shaderBuilder.addFunctionLines(-1, "return 1.0;");
    }).toThrowDeveloperError();
  });

  it("addFunctionLines throws for undefined lines", function () {
    const shaderBuilder = new ShaderBuilder();
    shaderBuilder.addFunction(
      "testFunctionVS",
      signature,
      ShaderDestination.VERTEX,
    );
    expect(function () {
      return shaderBuilder.addFunctionLines("testFunctionVS", undefined);
    }).toThrowDeveloperError();
  });

  it("addFunctionLines throws for invalid lines", function () {
    const shaderBuilder = new ShaderBuilder();
    shaderBuilder.addFunction(
      "testFunctionVS",
      signature,
      ShaderDestination.VERTEX,
    );
    expect(function () {
      return shaderBuilder.addFunctionLines("testFunctionVS", -1);
    }).toThrowDeveloperError();
  });

  it("addFunctionLines adds lines to the body of a function", function () {
    const shaderBuilder = new ShaderBuilder();
    shaderBuilder.addFunction(
      "testFunctionVS",
      signature,
      ShaderDestination.VERTEX,
    );
    shaderBuilder.addFunction(
      "testFunctionFS",
      signature,
      ShaderDestination.FRAGMENT,
    );

    shaderBuilder.addFunctionLines("testFunctionVS", [
      "v_color = vec3(0.0);",
      "return 1.0;",
    ]);
    shaderBuilder.addFunctionLines("testFunctionFS", [
      "return 1.0 - step(0.3, radius);",
    ]);

    const sources = shaderBuilder.buildShaderSources();
    checkVertexShader(
      sources,
      [],
      [signature, "{", "    v_color = vec3(0.0);", "    return 1.0;", "}"],
    );
    checkFragmentShader(
      sources,
      [],
      [signature, "{", "    return 1.0 - step(0.3, radius);", "}"],
    );
  });

  it("addFunctionLines adds a single line to the body of the function", function () {
    const shaderBuilder = new ShaderBuilder();
    shaderBuilder.addFunction(
      "testFunctionVS",
      signature,
      ShaderDestination.VERTEX,
    );
    shaderBuilder.addFunction(
      "testFunctionFS",
      signature,
      ShaderDestination.FRAGMENT,
    );

    shaderBuilder.addFunctionLines("testFunctionVS", "return 1.0;");
    shaderBuilder.addFunctionLines("testFunctionFS", "return 2.0;");

    const sources = shaderBuilder.buildShaderSources();
    checkVertexShader(sources, [], [signature, "{", "    return 1.0;", "}"]);
    checkFragmentShader(sources, [], [signature, "{", "    return 2.0;", "}"]);
  });

  it("addUniform throws for undefined type", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addUniform(undefined, "u_time");
    }).toThrowDeveloperError();
  });

  it("addUniform throws for invalid type", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addUniform(10, "u_time");
    }).toThrowDeveloperError();
  });

  it("addUniform throws for undefined identifier", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addUniform("vec3");
    }).toThrowDeveloperError();
  });

  it("addUniform throws for invalid identifier", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addUniform("vec3", 0);
    }).toThrowDeveloperError();
  });

  it("addUniform puts the uniform in the destination shader(s)", function () {
    const shaderBuilder = new ShaderBuilder();
    shaderBuilder.addUniform(
      "vec3",
      "u_gridDimensions",
      ShaderDestination.VERTEX,
    );
    shaderBuilder.addUniform(
      "vec2",
      "u_mousePosition",
      ShaderDestination.FRAGMENT,
    );
    shaderBuilder.addUniform("float", "u_time", ShaderDestination.BOTH);
    const sources = shaderBuilder.buildShaderSources();
    checkVertexShader(
      sources,
      [],
      ["uniform vec3 u_gridDimensions;", "uniform float u_time;"],
    );
    checkFragmentShader(
      sources,
      [],
      ["uniform vec2 u_mousePosition;", "uniform float u_time;"],
    );
  });

  it("addUniform defaults to both shaders", function () {
    const shaderBuilder = new ShaderBuilder();
    shaderBuilder.addUniform("float", "u_time");
    const sources = shaderBuilder.buildShaderSources();
    checkVertexShader(sources, [], ["uniform float u_time;"]);
    checkFragmentShader(sources, [], ["uniform float u_time;"]);
  });

  it("setPositionAttribute throws for undefined type", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.setPositionAttribute(undefined, "a_position");
    }).toThrowDeveloperError();
  });

  it("setPositionAttribute throws for invalid type", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.setPositionAttribute(0, "a_position");
    }).toThrowDeveloperError();
  });

  it("setPositionAttribute throws for undefined identifier", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.setPositionAttribute("vec3", undefined);
    }).toThrowDeveloperError();
  });

  it("setPositionAttribute throws for invalid identifier", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.setPositionAttribute("vec3", 0);
    }).toThrowDeveloperError();
  });

  it("setPositionAttribute creates a position attribute in location 0", function () {
    const shaderBuilder = new ShaderBuilder();

    // Even though these are declared out of order, position will always
    // be assigned to location 0, and other attributes are assigned to
    // locations 1 or greater.
    const normalLocation = shaderBuilder.addAttribute("vec3", "a_normal");
    const positionLocation = shaderBuilder.setPositionAttribute(
      "vec3",
      "a_position",
    );
    expect(positionLocation).toBe(0);
    expect(normalLocation).toBe(1);
    const sources = shaderBuilder.buildShaderSources();
    const expectedAttributes = ["in vec3 a_position;", "in vec3 a_normal;"];
    checkVertexShader(sources, [], expectedAttributes);
    checkFragmentShader(sources, [], []);

    const expectedLocations = {
      a_position: 0,
      a_normal: 1,
    };
    expect(shaderBuilder.attributeLocations).toEqual(expectedLocations);
    expect(sources.attributeLocations).toEqual(expectedLocations);
  });

  it("setPositionAttribute throws if called twice", function () {
    const shaderBuilder = new ShaderBuilder();
    const positionLocation = shaderBuilder.setPositionAttribute(
      "vec3",
      "a_position",
    );
    expect(positionLocation).toBe(0);
    expect(function () {
      return shaderBuilder.setPositionAttribute("vec3", "a_position2");
    }).toThrowDeveloperError();
  });

  it("addAttribute throws for undefined type", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addAttribute(undefined, "a_position");
    }).toThrowDeveloperError();
  });

  it("addAttribute throws for invalid type", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addAttribute(0, "a_position");
    }).toThrowDeveloperError();
  });

  it("addAttribute throws for undefined identifier", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addAttribute("vec2", undefined);
    }).toThrowDeveloperError();
  });

  it("addAttribute throws for invalid identifier", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addAttribute("vec2", 0);
    }).toThrowDeveloperError();
  });

  it("addAttribute creates an attribute in the vertex shader", function () {
    const shaderBuilder = new ShaderBuilder();

    const colorLocation = shaderBuilder.addAttribute("vec4", "a_color");
    const normalLocation = shaderBuilder.addAttribute("vec3", "a_normal");
    expect(colorLocation).toBe(1);
    expect(normalLocation).toBe(2);
    const sources = shaderBuilder.buildShaderSources();
    const expectedAttributes = ["in vec4 a_color;", "in vec3 a_normal;"];
    checkVertexShader(sources, [], expectedAttributes);
    checkFragmentShader(sources, [], []);
    const expectedLocations = {
      a_color: 1,
      a_normal: 2,
    };
    expect(shaderBuilder.attributeLocations).toEqual(expectedLocations);
    expect(sources.attributeLocations).toEqual(expectedLocations);
  });

  it("addAttribute handles matrix attribute locations correctly", function () {
    const shaderBuilder = new ShaderBuilder();

    const matrixLocation = shaderBuilder.addAttribute("mat3", "a_warpMatrix");
    const colorLocation = shaderBuilder.addAttribute("vec3", "a_color");
    expect(matrixLocation).toBe(1);

    // this is 4 because the mat3 takes up locations 1, 2 and 3
    expect(colorLocation).toBe(4);
    const sources = shaderBuilder.buildShaderSources();
    const expectedAttributes = ["in mat3 a_warpMatrix;", "in vec3 a_color;"];
    checkVertexShader(sources, [], expectedAttributes);
    checkFragmentShader(sources, [], []);
    const expectedLocations = {
      a_warpMatrix: 1,
      a_color: 4,
    };
    expect(shaderBuilder.attributeLocations).toEqual(expectedLocations);
    expect(sources.attributeLocations).toEqual(expectedLocations);
  });

  it("addVarying throws for undefined type", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addVarying(undefined, "v_uv");
    }).toThrowDeveloperError();
  });

  it("addVarying throws for invalid type", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addVarying(0, "v_uv");
    }).toThrowDeveloperError();
  });

  it("addVarying throws for undefined identifier", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addVarying("vec2", undefined);
    }).toThrowDeveloperError();
  });

  it("addVarying throws for invalid identifier", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addVarying("vec2", 0);
    }).toThrowDeveloperError();
  });

  it("addVarying adds varyings to both shaders", function () {
    const shaderBuilder = new ShaderBuilder();
    shaderBuilder.addVarying("vec2", "v_uv");

    const expectedVaryings = ["vec2 v_uv;"];
    const expectedVertexVaryings = expectedVaryings.map(
      (varying) => `out ${varying}`,
    );
    const expectedFragmentVaryings = expectedVaryings.map(
      (varying) => `in ${varying}`,
    );

    const sources = shaderBuilder.buildShaderSources();
    checkVertexShader(sources, [], expectedVertexVaryings);
    checkFragmentShader(sources, [], expectedFragmentVaryings);
  });

  it("addVertexLines throws for undefined lines", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addVertexLines(undefined);
    }).toThrowDeveloperError();
  });

  it("addVertexLines throws for invalid lines", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addVertexLines(-1);
    }).toThrowDeveloperError();
  });

  it("addVertexLines appends lines to the vertex shader", function () {
    const shaderBuilder = new ShaderBuilder();
    const vertexLines = [
      "void main()",
      "{",
      "    gl_Position = vec4(0.0, 0.0, 0.0, 1.0);",
      "}",
    ];
    shaderBuilder.addVertexLines(vertexLines);
    const sources = shaderBuilder.buildShaderSources();
    checkVertexShader(sources, [], vertexLines);
  });

  it("addVertexLines appends a single line to the shader", function () {
    const shaderBuilder = new ShaderBuilder();
    shaderBuilder.addVertexLines("float sum;");
    const sources = shaderBuilder.buildShaderSources();
    checkVertexShader(sources, [], ["float sum;"]);
  });

  it("addFragmentLines throws for undefined lines", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addFragmentLines(undefined);
    }).toThrowDeveloperError();
  });

  it("addFragmentLines throws for invalid lines", function () {
    const shaderBuilder = new ShaderBuilder();
    expect(function () {
      return shaderBuilder.addFragmentLines(-1);
    }).toThrowDeveloperError();
  });

  it("addFragmentLines appends lines to the fragment shader", function () {
    const shaderBuilder = new ShaderBuilder();
    const fragmentLines = [
      "void main()",
      "{",
      "    out_FragColor = vec4(1.0, 0.5, 0.0, 1.0);",
      "}",
    ];
    shaderBuilder.addFragmentLines(fragmentLines);
    const sources = shaderBuilder.buildShaderSources();
    checkFragmentShader(sources, [], fragmentLines);
  });

  it("addFragmentLines appends a single line to the fragment shader", function () {
    const shaderBuilder = new ShaderBuilder();
    shaderBuilder.addFragmentLines("float sum;");
    const sources = shaderBuilder.buildShaderSources();
    checkFragmentShader(sources, [], ["float sum;"]);
  });

  it("buildShaderSources assembles both stages", function () {
    const shaderBuilder = new ShaderBuilder();
    shaderBuilder.setPositionAttribute("vec3", "a_position");
    shaderBuilder.addAttribute("vec3", "a_uv");
    shaderBuilder.addVarying("vec2", "v_uv");
    shaderBuilder.addDefine("BLUE_TINT", 0.5, ShaderDestination.FRAGMENT);
    const vertexLines = [
      "void main()",
      "{",
      "    v_uv = a_uv",
      "    gl_Position = vec4(a_position, 1.0);",
      "}",
    ];
    shaderBuilder.addVertexLines(vertexLines);

    const fragmentLines = [
      "void main()",
      "{",
      "    out_FragColor = vec4(v_uv, BLUE_TINT, 1.0);",
      "}",
    ];
    shaderBuilder.addFragmentLines(fragmentLines);

    const expectedAttributes = ["in vec3 a_position;", "in vec3 a_uv;"];

    const expectedVaryings = ["vec2 v_uv;"];
    const expectedVertexVaryings = expectedVaryings.map(
      (varying) => `out ${varying}`,
    );
    const expectedFragmentVaryings = expectedVaryings.map(
      (varying) => `in ${varying}`,
    );

    const sources = shaderBuilder.buildShaderSources();
    checkVertexShader(
      sources,
      [],
      expectedAttributes.concat(expectedVertexVaryings, vertexLines),
    );
    checkFragmentShader(
      sources,
      ["BLUE_TINT 0.5"],
      expectedFragmentVaryings.concat(fragmentLines),
    );
  });
});
