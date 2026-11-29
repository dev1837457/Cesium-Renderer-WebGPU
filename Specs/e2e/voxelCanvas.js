import { expect } from "./test.js";

export async function expectVoxelCanvas(page, canvas, testInfo, name) {
  await expect(canvas).toBeVisible({ timeout: 25000 });
  expect(
    await canvas.evaluate((element) => element.getContext("webgpu") !== null),
  ).toBe(true);
  await expect(async () => {
    expect(
      await countVisiblePixels(page, await canvas.screenshot()),
    ).toBeGreaterThan(100);
  }).toPass({ timeout: 10000 });
  const screenshot = await canvas.screenshot({
    path: testInfo.outputPath(`${name}.png`),
  });
  await testInfo.attach(name, { body: screenshot, contentType: "image/png" });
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
