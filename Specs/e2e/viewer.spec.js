import { test, expect } from "./test.js";

test("Viewer renders", async ({ cesiumPage }) => {
  await cesiumPage.goto();

  await cesiumPage.page.evaluate(async () => {
    await Cesium.Viewer.create("cesiumContainer");
  });

  await cesiumPage.page.waitForLoadState("networkidle");
  await expect(cesiumPage.page).toHaveScreenshot();
});
