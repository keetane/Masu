import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { worksheet } from "../src/engine.ts";
import { fresh, start, storageKey } from "../src/session.ts";
import { serveDistribution } from "./static-server.mjs";

const server = await serveDistribution();
const base =
  process.env.MASU_PADDING_URL ||
  "http://127.0.0.1:" + server.address().port + "/Masu-test/";
let browser;
try {
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 1000 },
  });
  page.setDefaultTimeout(10000);
  const errors = [],
    outside = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    if (!r.url().startsWith(base)) outside.push(r.url());
  });
  const problem = { op: 3, nums: ["1073", "38"] },
    w = worksheet(problem);
  const data = fresh();
  data.config.op = 3;
  data.active = start([problem]);
  // Reproduce the user's tentative 3 * 38 = 114 calculation, before grading.
  Object.assign(data.active.items[0], { at: 3 });
  data.active.items[0].values.splice(0, 3, "3", "2", "4");
  await page.goto(base);
  await page.evaluate(
    ({ key, data }) => localStorage.setItem(key, JSON.stringify(data)),
    { key: storageKey, data },
  );
  await page.goto(base + "#/practice");
  await page.reload();
  const active = page.locator('[data-step="3"].active');
  await active.waitFor();
  assert.equal(await page.locator("[data-step]").count(), 14);
  assert.equal(await page.locator(".wrong").count(), 0);
  const dummyIndex = w.cells.findIndex(
    (c) => c.placeholder && c.row === 6 && c.col === 0,
  );
  const dummy = page.locator('[data-cell="' + dummyIndex + '"]');
  assert.equal(await dummy.getAttribute("aria-hidden"), "true");
  assert.equal(await dummy.getAttribute("data-step"), null);
  assert.equal(await dummy.textContent(), "");
  const ghostBox = await dummy.boundingBox(),
    activeBox = await active.boundingBox();
  assert.ok(Math.abs(activeBox.x - ghostBox.x - 44) < 1);
  assert.ok(Math.abs(activeBox.y - ghostBox.y) < 1);
  assert.equal(ghostBox.width, activeBox.width);
  assert.equal(ghostBox.height, activeBox.height);
  assert.equal(
    await dummy.evaluate((n) => getComputedStyle(n).borderColor),
    await page
      .locator('[data-step="2"]')
      .evaluate((n) => getComputedStyle(n).borderColor),
  );
  await dummy.click();
  assert.equal(await active.count(), 1);
  await page.screenshot({
    path: "docs/screenshots/division-padding-1073-38-desktop.png",
  });
  await page.setViewportSize({ width: 844, height: 390 });
  await active.scrollIntoViewIfNeeded();
  await page
    .locator(".board-stage")
    .evaluate((node) =>
      window.scrollBy(0, node.getBoundingClientRect().top - 12),
    );
  await page.screenshot({
    path: "docs/screenshots/division-padding-1073-38-landscape.png",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 0));
  // Capture a fresh mobile viewport to avoid Chromium sticky-layer artifacts
  // after repeated orientation changes in the same screenshot surface.
  const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  mobile.on("pageerror", (e) => errors.push(e.message));
  mobile.on("request", (r) => {
    if (!r.url().startsWith(base)) outside.push(r.url());
  });
  await mobile.addInitScript(
    ({ key, data }) => localStorage.setItem(key, JSON.stringify(data)),
    { key: storageKey, data },
  );
  await mobile.goto(base + "#/practice");
  await mobile.locator('[data-step="3"].active').waitFor();
  await mobile.screenshot({
    path: "docs/screenshots/division-padding-1073-38-mobile.png",
    fullPage: true,
  });
  await mobile.close();
  const geometry = () =>
    page.locator(".division-sheet").evaluate((board) => ({
      size: board.getAttribute("style"),
      cells: [...board.querySelectorAll("[data-cell]")].map((n) => [
        n.dataset.cell,
        n.getAttribute("style"),
      ]),
    }));
  const initial = await geometry();
  for (let i = 3; i < w.steps.length; i++) {
    await page.keyboard.press(w.steps[i].value);
    assert.deepEqual(await geometry(), initial);
  }
  await page.getByRole("button", { name: "採点", exact: true }).click();
  assert.ok((await page.locator(".wrong").count()) > 0);
  assert.equal(
    await page.locator(".padding-cell.wrong,.padding-cell.active").count(),
    0,
  );
  assert.ok(
    await page
      .locator(".padding-cell")
      .evaluateAll((nodes) => nodes.every((n) => n.textContent === "")),
  );
  await page.reload();
  await page.locator(".division-sheet").waitFor();
  assert.deepEqual(await geometry(), initial);
  await page.getByRole("button", { name: "English", exact: true }).click();
  assert.deepEqual(await geometry(), initial);
  await page.getByRole("button", { name: "日本語", exact: true }).click();
  // A fresh, fully correct solution still requires only the original 14 inputs.
  data.active = start([problem]);
  await page.evaluate(
    ({ key, data }) => localStorage.setItem(key, JSON.stringify(data)),
    { key: storageKey, data },
  );
  await page.reload();
  await page.locator('[data-step="0"].active').waitFor();
  for (const step of w.steps)
    await page.getByRole("button", { name: step.value, exact: true }).click();
  await page.getByRole("button", { name: "採点", exact: true }).click();
  assert.equal(await page.locator('[data-grade-status="correct"]').count(), 1);
  assert.equal(await page.locator(".wrong").count(), 0);
  for (const width of [320, 390, 844, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    assert.equal(
      await page.locator(".padding-cell").count(),
      w.cells.filter((c) => c.placeholder).length,
    );
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(outside, []);
  console.log(
    "PASS 1073/38 blank places, tentative wrong quotient, geometry, non-input padding, unchanged 14-step grading, reload, JA/EN and mobile/landscape screenshots",
  );
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
