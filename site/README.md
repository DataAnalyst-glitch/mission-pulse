# MissionPulse landing site

Static site, no build step, no framework. three.js 0.160.0 is vendored in `vendor/` (MIT, no CDN).
All sample data on the page is fictional (mission PEGASUS-1). The page contains no install link; it says the link is in the Devpost submission.

## Preview locally
ES modules do not load from `file://`, so serve the folder:

    python -m http.server 8080 --directory site
    # or: npx --yes serve site

Then open http://localhost:8080.

## Fill in the demo video
Edit `js/config.js` and set `VIDEO_URL` to an `https://` link. While it is empty the video button and link are hidden.

## Deploy to GitHub Pages (owner action, not done automatically)
1. Repository Settings > Pages > Source: **GitHub Actions**.
2. Push to `main`. `.github/workflows/pages.yml` uploads `site/` and deploys it.

## Keeping claims accurate
Every statement should trace to `README.md` or `docs/evidence/`. Do not add Teamwork Graph, conjunction data, Marketplace, compliance or customer claims.
