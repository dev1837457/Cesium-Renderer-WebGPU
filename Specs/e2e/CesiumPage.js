export class CesiumPage {
  constructor(page) {
    this.page = page;
  }

  async goto() {
    await this.page.goto(`/Specs/e2e/cesium.html`);

    await this.page.addScriptTag({
      path: process.env.release
        ? "Build/Cesium/Cesium.js"
        : "Build/CesiumUnminified/Cesium.js",
    });
    await this.page.addScriptTag({
      content: process.env.release
        ? `window.CESIUM_BASE_URL = "../../Build/Cesium/";`
        : `window.CESIUM_BASE_URL = "../../Build/CesiumUnminified/";`,
    });
  }

  async waitForGlobe(viewer) {
    // Network idle can occur between loading the imagery provider and
    // requesting its first tiles. Check the rendered surface at the camera
    // target as well, since an empty load queue also occurs before frame one.
    await this.page.waitForFunction((viewer) => {
      const { camera, canvas, globe } = viewer.scene;
      if (!viewer.imageryLayers.get(0)?.ready || !globe.tilesLoaded) {
        return false;
      }
      const center = new Cesium.Cartesian2(
        canvas.clientWidth * 0.5,
        canvas.clientHeight * 0.5,
      );
      const ray = camera.getPickRay(center);
      return ray !== undefined && globe.pick(ray, viewer.scene) !== undefined;
    }, viewer);
  }
}
