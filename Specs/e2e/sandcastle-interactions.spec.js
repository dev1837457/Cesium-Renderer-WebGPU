import { test, expect } from "./test.js";
import { expectVoxelCanvas } from "./voxelCanvas.js";

test("Sandcastle picks a fresh voxel sample after switching shapes", async ({
  page,
}, testInfo) => {
  test.setTimeout(60000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/Apps/Sandcastle2/standalone.html?id=voxel-picking");
  const frame = page.frameLocator("iframe").first();
  const menu = frame.locator("#toolbar select");
  const canvas = frame.locator(".cesium-widget canvas");
  const picked = frame.locator("#pickedCoordinate");
  const coordinate = /^Sample center x = -?\d+, y = -?\d+, z = -?\d+$/;
  await expectVoxelCanvas(page, canvas, testInfo, "voxel-picking");
  await expect(menu.locator("option")).toHaveCount(3);

  for (const index of [0, 1, 2]) {
    if (index !== 0) {
      await menu.selectOption({ index });
      await expect(picked).toHaveText("Sample center");
    }
    const shape = await menu.locator("option:checked").textContent();
    await expect(async () => {
      const { width, height } = await canvas.boundingBox();
      for (const [u, v] of [
        [0.51, 0.54],
        [0.58, 0.62],
        [0.44, 0.46],
        [0.42, 0.52],
        [0.6, 0.4],
        [0.5, 0.5],
      ]) {
        await canvas.hover({
          position: { x: width * u, y: height * v },
          force: true,
          timeout: 1000,
        });
        await expect(picked)
          .toHaveText(coordinate, { timeout: 650 })
          .catch(() => {});
        if (coordinate.test(await picked.textContent())) {
          return;
        }
      }
      await expect(picked).toHaveText(coordinate, { timeout: 650 });
    }, `Can pick a sample from ${shape}`).toPass({ timeout: 18000 });
  }
  expect(errors).toEqual([]);
});

test("Sandcastle raises camera change events during user zoom", async ({
  page,
}) => {
  await page.goto("/Apps/Sandcastle2/standalone.html?id=camera");
  const frame = page.frameLocator("iframe").first();
  const menu = frame.locator("#toolbar select");
  const canvas = frame.locator(".cesium-widget canvas");
  const changed = frame.locator("#cameraChanged");

  await menu.selectOption({ label: "Camera changed event" });
  await expect(changed).toBeHidden();
  await canvas.hover();
  await expect(async () => {
    await page.mouse.wheel(0, -500);
    await expect(changed).toHaveText(/^Camera Changed: \d+, [\d.]+$/, {
      timeout: 700,
    });
    await expect(changed).toBeVisible();
  }).toPass({ timeout: 8000 });
});

test("Sandcastle switches between 2D, Columbus View, and 3D", async ({
  page,
}) => {
  await page.goto("/Apps/Sandcastle2/standalone.html?id=hello-world");
  const frame = page.frameLocator("iframe").first();
  const picker = frame.locator(".cesium-sceneModePicker-wrapper");
  const selected = picker.locator("button").first();
  await expect(selected).toHaveAttribute("title", "3D");

  for (const mode of ["2D", "Columbus View", "3D"]) {
    await selected.click();
    await picker.locator(`button[title="${mode}"]`).click();
    await expect(selected).toHaveAttribute("title", mode);
    await expect(frame.locator(".cesium-widget canvas")).toBeVisible();
    await expect(frame.locator(".cesium-widget-errorPanel")).toHaveCount(0);
  }
});
