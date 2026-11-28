import { test, expect } from "./test.js";

for (const slug of ["voxels", "voxel-picking"]) {
  test(`Sandcastle renders the ${slug} example`, async ({ page }, testInfo) => {
    test.setTimeout(45000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`/Apps/Sandcastle2/standalone.html?id=${slug}`);
    const frame = page.frameLocator("iframe").first();
    const canvas = frame.locator("canvas").first();
    await expect(canvas).toBeVisible({ timeout: 25000 });
    expect(
      await canvas.evaluate((element) => element.getContext("webgpu") !== null),
    ).toBe(true);

    if (slug === "voxel-picking") {
      // A real mouse move must resolve a voxel sample once procedural tiles load.
      const selected = frame.locator("#pickedCoordinate");
      await expect(async () => {
        const { width, height } = await canvas.boundingBox();
        for (const offset of [0.45, 0.5, 0.55]) {
          await canvas.hover({
            position: { x: width * offset, y: height * 0.5 },
          });
        }
        await expect(selected).toHaveText(
          /^Sample center x = -?\d+, y = -?\d+, z = -?\d+$/,
          { timeout: 350 },
        );
      }).toPass({ timeout: 15000 });
    }

    await expect(async () => {
      const screenshot = await canvas.screenshot();
      const visible = await countVisiblePixels(page, screenshot);
      expect(visible).toBeGreaterThan(100);
    }).toPass({ timeout: 10000 });
    const screenshot = await canvas.screenshot({
      path: testInfo.outputPath(`${slug}.png`),
    });
    await testInfo.attach(slug, { body: screenshot, contentType: "image/png" });
    expect(errors).toEqual([]);
  });
}

async function countVisiblePixels(page, screenshot) {
  return page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const sampled = document.createElement("canvas");
    sampled.width = sampled.height = 32;
    const ctx = sampled.getContext("2d");
    ctx.drawImage(image, 0, 0, 32, 32);
    const pixels = ctx.getImageData(0, 0, 32, 32).data;
    let visible = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      visible += Number(Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > 30);
    }
    return visible;
  }, screenshot.toString("base64"));
}
