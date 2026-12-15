// Page behaviour. Two jobs:
//   1. Show the demo video button only when VIDEO_URL is filled in.
//   2. Start the 3D hero, unless the user prefers reduced motion.
// Everything here is optional: the page is fully readable without JavaScript.

import { VIDEO_URL } from "./config.js";

// ---- 1. Demo video button ------------------------------------------------
// Only https links are accepted, so a typo can never become a javascript: link.
const videoUrl = (VIDEO_URL || "").trim();
if (/^https:\/\//i.test(videoUrl)) {
  const btn = document.getElementById("video-btn");
  const item = document.getElementById("video-item");
  const link = document.getElementById("video-link");
  for (const a of [btn, link]) {
    a.href = videoUrl;
    a.rel = "noopener";
  }
  btn.hidden = false;
  item.hidden = false;
}

// ---- 2. 3D hero ----------------------------------------------------------
const stage = document.getElementById("stage");
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

if (stage && !reduceMotion) {
  // Start late: after the page has loaded, then a short pause, then only when the browser is idle.
  // The static SVG is shown meanwhile, so the page is readable and interactive first and the
  // 670 KB three.js file never competes with the first paint.
  const start = () => {
    // Dynamic import: if it fails (offline, blocked) the static SVG simply stays.
    import("./hero.js")
      .then((m) => m.startHero(stage))
      .catch((err) => console.info("3D hero not started, showing the static image:", err && err.message));
  };
  const schedule = () => setTimeout(() => {
    if ("requestIdleCallback" in window) requestIdleCallback(start, { timeout: 2000 });
    else start();
  }, 3000);
  if (document.readyState === "complete") schedule();
  else window.addEventListener("load", schedule, { once: true });
}
