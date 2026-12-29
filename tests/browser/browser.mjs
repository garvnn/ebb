/** Shared browser helper: real GPU, no window. Uses installed Chrome, falls back to Playwright's Chromium. */
import { chromium } from "playwright-core";
export const launch = async (extra = []) => {
  const args = ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required", "--mute-audio", ...extra];
  if (process.platform !== "darwin") args.shift();
  try { return await chromium.launch({ channel: "chrome", headless: true, args }); }
  catch { return await chromium.launch({ headless: true, args }); }
};
export const watch = (page, tag, log = []) => {
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) log.push(`[${tag}] ${m.type()}: ${m.text().slice(0, 1500)}`); });
  page.on("pageerror", (e) => log.push(`[${tag}] pageerror: ${e.message}`));
  return log;
};
