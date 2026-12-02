const path = require("path");
const { pathToFileURL } = require("url");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");

(async () => {
  const racine = path.resolve(__dirname, "..");
  let navigateur;
  try { navigateur = await chromium.launch({ channel: "msedge" }); }
  catch { navigateur = await chromium.launch({ channel: "chrome" }); }
  const page = await navigateur.newPage();
  await page.goto(pathToFileURL(path.join(racine, "rapport.html")).href, { waitUntil: "load" });
  await page.pdf({ path: path.join(racine, "rapport.pdf"), format: "A4", printBackground: true, preferCSSPageSize: true });
  await navigateur.close();
  console.log("rapport.pdf généré");
})().catch(e => { console.error(e); process.exit(1); });
