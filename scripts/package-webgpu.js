import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = resolve(root, "Build/WebGPU");
const npm = process.env.npm_execpath;
if (!npm) {
  throw new Error("Run npm run pack-webgpu from the renderer checkout.");
}
const upstream = JSON.parse(readFileSync(join(root, "package.json")));
const version = upstream.version;
const build = "Build/Cesium";
const declarations = "Source/Cesium.d.ts";
const files = [
  "LICENSE.md",
  "ThirdParty.json",
  "README.md",
  declarations,
  ...[
    "Cesium.js",
    "index.js",
    "index.cjs",
    "Assets",
    "ThirdParty",
    "Workers",
    "Widgets",
  ].map((name) => `${build}/${name}`),
];
mkdirSync(output, { recursive: true });
const stage = mkdtempSync(join(output, "stage-"));
try {
  for (const file of files) {
    cpSync(join(root, file), join(stage, file), { recursive: true });
  }
  // Only pre-6.0 DOM libraries need ambient WebGPU declarations. Bundle the
  // pinned type package (including its license) for offline installation.
  const gpuTypes = "@webgpu/types";
  const gpuPackage = join(root, "node_modules", gpuTypes);
  const { version: typesVersion } = JSON.parse(
    readFileSync(join(gpuPackage, "package.json")),
  );
  if (typesVersion !== upstream.devDependencies[gpuTypes]) {
    throw new Error("Run npm install to refresh the WebGPU declarations.");
  }
  for (const file of ["LICENSE", "package.json", "dist/index.d.ts"]) {
    cpSync(join(gpuPackage, file), join(stage, "node_modules", gpuTypes, file));
  }
  const legacyTypes = "Source/Cesium-ts5.d.ts";
  writeFileSync(
    join(stage, legacyTypes),
    '/// <reference types="@webgpu/types" />\nexport * from "./Cesium.js";\n',
  );
  // Include workers, static resources and declarations in the build identity.
  const hash = createHash("sha256");
  const paths = readdirSync(stage, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      join(entry.parentPath, entry.name)
        .slice(stage.length + 1)
        .replaceAll("\\", "/"),
    )
    .sort();
  for (const path of paths) {
    hash
      .update(path)
      .update("\0")
      .update(
        createHash("sha256")
          .update(readFileSync(join(stage, path)))
          .digest(),
      );
  }
  const revision = hash.digest("hex").slice(0, 12);
  const manifest = {
    name: "@dev1837457/cesium-renderer-webgpu",
    version: `${version}-webgpu.b${revision}`,
    cesiumVersion: version,
    description:
      "Independent WebGPU port of CesiumJS with bundled workers and widgets",
    license: upstream.license,
    repository: "github:dev1837457/Cesium-Renderer-WebGPU",
    private: true,
    type: "module",
    main: "./Build/Cesium/index.cjs",
    module: "./Build/Cesium/index.js",
    types: "./Source/Cesium.d.ts",
    typesVersions: { "<6.0": { [declarations]: [legacyTypes] } },
    dependencies: { [gpuTypes]: typesVersion },
    bundledDependencies: [gpuTypes],
    exports: {
      ".": {
        "types@<6.0": `./${legacyTypes}`,
        types: "./Source/Cesium.d.ts",
        import: "./Build/Cesium/index.js",
        require: "./Build/Cesium/index.cjs",
      },
      "./package.json": "./package.json",
      "./Build/Cesium/*": "./Build/Cesium/*",
    },
  };
  writeFileSync(
    join(stage, "package.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  execFileSync(
    process.execPath,
    [npm, "pack", "--ignore-scripts", "--silent", "--pack-destination", output],
    { cwd: stage, stdio: "inherit" },
  );
} finally {
  if (dirname(stage) === output) {
    rmSync(stage, { recursive: true, force: true, maxRetries: 3 });
  }
}
