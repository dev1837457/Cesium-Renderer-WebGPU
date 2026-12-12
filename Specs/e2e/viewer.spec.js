import { test, expect } from "./test.js";

test("Viewer renders", async ({ cesiumPage }) => {
  await cesiumPage.goto();

  const viewer = await cesiumPage.page.evaluateHandle(() =>
    Cesium.Viewer.create("cesiumContainer"),
  );

  await cesiumPage.waitForGlobe(viewer);
  await expect(cesiumPage.page).toHaveScreenshot();
});
