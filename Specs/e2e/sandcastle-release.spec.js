import { test, expect } from "./test.js";
import { expectVoxelCanvas } from "./voxelCanvas.js";

test("Sandcastle renders the voxels example", async ({ page }, testInfo) => {
  test.setTimeout(45000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/Apps/Sandcastle2/standalone.html?id=voxels");
  const canvas = page.frameLocator("iframe").first().locator("canvas").first();
  await expectVoxelCanvas(page, canvas, testInfo, "voxels");
  expect(errors).toEqual([]);
});
