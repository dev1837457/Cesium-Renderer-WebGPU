// Exercise the example's controls in the bucket, where the WebGPU canvas lives.
export default async function auditInteractions(page, actions) {
  const frame = page
    .frames()
    .find((frame) => frame.parentFrame() === page.mainFrame());
  if (frame === undefined) {
    throw new Error("Sandcastle example iframe did not load.");
  }

  const toggles = frame.locator('[data-kiwi-control-type="checkable"]');
  for (const toggle of await toggles.all()) {
    if (await toggle.isVisible()) {
      const label = (await toggle.textContent()).trim();
      const checkbox = toggle.locator('input[type="checkbox"]');
      const before = await checkbox.isChecked();
      await toggle.click({ timeout: 5000 });
      if ((await checkbox.isChecked()) === before) {
        throw new Error(`Toggle did not change state: ${label}`);
      }
      actions.push({ control: "toggle", label });
    }
  }

  const checkboxes = frame.locator(
    '#toolbar input[type="checkbox"]:not([class~="stratakit-mimic-switch"])',
  );
  for (const checkbox of (await checkboxes.all()).slice(0, 8)) {
    if ((await checkbox.isVisible()) && (await checkbox.isEnabled())) {
      const checked = await checkbox.isChecked();
      await checkbox.press("Space", { timeout: 5000 });
      if ((await checkbox.isChecked()) === checked) {
        continue;
      }
      actions.push({
        control: "checkbox",
        label:
          (await checkbox.getAttribute("aria-label")) ??
          (await checkbox.getAttribute("data-bind")) ??
          "",
      });
    }
  }

  for (const radio of (
    await frame.locator('#toolbar input[type="radio"]').all()
  ).slice(0, 8)) {
    if (
      (await radio.isVisible()) &&
      (await radio.isEnabled()) &&
      !(await radio.isChecked())
    ) {
      await radio.press("Space", { timeout: 5000 });
      if (await radio.isChecked()) {
        actions.push({ control: "radio", label: await radio.inputValue() });
        await page.waitForTimeout(120);
      }
    }
  }

  for (const menu of await frame.locator("select").all()) {
    if (!(await menu.isVisible()) || !(await menu.isEnabled())) {
      continue;
    }
    const options = await menu.evaluate((element) =>
      Array.from(element.options)
        .filter((option) => !option.disabled && !option.selected)
        .slice(0, 3)
        .map((option) => ({ index: option.index, label: option.textContent })),
    );
    for (const { index, label } of options) {
      await menu.selectOption({ index }, { timeout: 5000 });
      actions.push({ control: "menu", label });
      await page.waitForTimeout(120);
    }
  }

  for (const slider of await frame.locator('input[type="range"]').all()) {
    if (!(await slider.isVisible()) || !(await slider.isEnabled())) {
      continue;
    }
    const previous = await slider.inputValue();
    await slider.press("ArrowRight", { timeout: 5000 });
    if ((await slider.inputValue()) === previous) {
      await slider.press("ArrowLeft", { timeout: 5000 });
    }
    if ((await slider.inputValue()) !== previous) {
      actions.push({
        control: "range",
        label:
          (await slider.getAttribute("aria-label")) ??
          (await slider.getAttribute("data-bind")) ??
          "",
      });
    }
  }

  // Use example buttons whose labels describe in-scene display or navigation.
  const buttons = frame.locator("button.stratakit-mimic-button").filter({
    hasText:
      /^(Toggle |Show |Hide |Zoom to |Fly to |Reset (Camera|View)|Birds.?eye [Vv]iew)/i,
  });
  for (const button of (await buttons.all()).slice(0, 3)) {
    if ((await button.isVisible()) && (await button.isEnabled())) {
      const label = (await button.textContent()).trim();
      await button.click({ timeout: 5000 });
      actions.push({ control: "button", label });
      await page.waitForTimeout(120);
    }
  }

  const canvas = frame.locator(".cesium-widget canvas").first();
  if (await canvas.isVisible()) {
    const { x, y, width, height } = await canvas.boundingBox();
    await page.mouse.move(x + width * 0.47, y + height * 0.52);
    await page.mouse.down();
    await page.mouse.move(x + width * 0.54, y + height * 0.49, { steps: 4 });
    await page.mouse.up();
    await page.mouse.wheel(0, -100);
    actions.push({ control: "canvas", label: "Hover, drag, and zoom" });
  }
}
