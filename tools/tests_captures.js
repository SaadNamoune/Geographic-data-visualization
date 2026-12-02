
const http = require("http");
const fs = require("fs");
const path = require("path");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");

const RACINE = path.resolve(__dirname, "..");
const CAPTURES = path.join(RACINE, "captures");
fs.mkdirSync(CAPTURES, { recursive: true });

const serveur = http.createServer((req, res) => {
  const fichier = path.join(RACINE, decodeURIComponent(new URL(req.url, "http://local").pathname));
  if (!fichier.startsWith(RACINE)) { res.writeHead(403); return res.end(); }
  fs.readFile(fichier, (err, contenu) => {
    if (err) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": fichier.endsWith(".html") ? "text/html; charset=utf-8" : "application/octet-stream" });
    res.end(contenu);
  });
});

const resultats = [];
function verifier(nom, ok, detail = "") {
  resultats.push({ test: nom, ok: !!ok, detail });
  console.log(`${ok ? "OK   " : "ÉCHEC"} ${nom}${detail ? "  (" + detail + ")" : ""}`);
}

const attendreCarte = page => page.waitForFunction(
  () => window.APP && APP.view.ready && !APP.view.updating && APP.view.stationary, null, { timeout: 60000 });

const ecran = (page, nom) => page.evaluate(n => {
  const g = APP.nodes.find(x => x.d.wilaya === n);
  const r = document.getElementById("mapWrap").getBoundingClientRect();
  return { x: r.left + g.px, y: r.top + g.py, mx: r.left + g.mx, my: r.top + g.my };
}, nom);

const centre = (page, selecteur, nom) => page.evaluate(([sel, nom]) => {
  const e = [...document.querySelectorAll(sel)].find(x => (x.closest("[data-wilaya]") || x).dataset.wilaya === nom);
  const b = e.getBoundingClientRect();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2, bas: b.y + b.height - 6 };
}, [selecteur, nom]);

const etat = page => page.evaluate(() => {
  const choisis = [...new Set([...document.querySelectorAll("[data-wilaya].is-selected")].map(e => e.dataset.wilaya))];
  const parVue = {};
  for (const v of ["chart", "pieChart", "bubbleChart", "treemapChart", "deviationChart", "parallelChart", "tableView", "mapOverlay"]) {
    parVue[v] = [...new Set([...document.querySelectorAll(`#${v} [data-wilaya].is-selected`)].map(e => e.dataset.wilaya))].join();
  }
  return {
    sel: APP.getSelected(),
    choisis,
    parVue,
    zoom: +APP.view.zoom.toFixed(2),
    centre: [APP.view.center.longitude, APP.view.center.latitude].map(v => +v.toFixed(3)),
    marqueur: [...APP.graphicByWilaya].filter(([, g]) => g.symbol.size === 17).map(([n]) => n).join(),
    message: document.getElementById("selectionInfo").textContent,
  };
});

(async () => {
  await new Promise(ok => serveur.listen(0, "127.0.0.1", ok));
  const URL_APP = `http://127.0.0.1:${serveur.address().port}/ArcGIS_D3.html`;
  let navigateur;
  try { navigateur = await chromium.launch({ channel: "msedge" }); }
  catch { navigateur = await chromium.launch({ channel: "chrome" }); }
  const page = await navigateur.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1.5 });
  const erreurs = [];
  page.on("console", m => { if (m.type() === "error") erreurs.push(m.text()); });
  page.on("pageerror", e => erreurs.push(e.message));
  const capture = (nom, cible = page, options = {}) => cible.screenshot({ path: path.join(CAPTURES, nom), ...options });
  const vue = async nom => { await page.click(`.chart-tab[data-view=${nom}]`); await page.waitForTimeout(1100); };

  await page.goto(URL_APP);
  await attendreCarte(page);
  await page.waitForTimeout(1500);
  await capture("01_tableau_de_bord.png");

  const t1 = await page.evaluate(() => ({
    n: APP.data.length,
    blida: APP.data.find(d => d.wilaya === "Blida"),
    marqueurs: APP.view.map.layers.find(l => l.title === "Algerian wilayas").graphics.length,
    champs: APP.data.every(d => ["wilaya", "longitude", "latitude", "population", "unemployment"].every(k => typeof d[k] === (k === "wilaya" ? "string" : "number"))),
  }));
  verifier("T1 : 9 wilayas dont Blida, 5 champs typés par enregistrement", t1.n === 9 && t1.blida && t1.champs, JSON.stringify(t1.blida));
  verifier("T1 : un marqueur ArcGIS par wilaya", t1.marqueurs === 9, `${t1.marqueurs} graphiques`);

  const t2 = await page.evaluate(() => {
    const hex = c => d3.color(c).formatHex();
    const remplissage = (sel, nom) => hex([...document.querySelectorAll(sel)].find(e => (e.closest("[data-wilaya]") || e).dataset.wilaya === nom).getAttribute("fill"));
    return APP.data.map(d => {
      const s = APP.graphicByWilaya.get(d.wilaya).symbol.color;
      return {
        carte: hex(`rgb(${s.r},${s.g},${s.b})`),
        autres: [remplissage("path.bar", d.wilaya), remplissage("path.slice", d.wilaya), remplissage("#bubbleChart circle.mark", d.wilaya),
          remplissage("#treemapChart rect.mark", d.wilaya), remplissage("rect.dev-bar", d.wilaya), remplissage("g.mini-chart rect.mbar", d.wilaya)],
        ligne: hex([...document.querySelectorAll("path.pc-line")].find(e => e.dataset.wilaya === d.wilaya).getAttribute("stroke")),
      };
    });
  });
  verifier("T2 : 9 couleurs distinctes", new Set(t2.map(c => c.carte)).size === 9);
  verifier("T2 : même couleur sur la carte et dans les 7 représentations (barres, part, bulle, treemap, écart, ligne, mini-graphique)",
    t2.every(c => c.autres.every(x => x === c.carte) && c.ligne === c.carte));

  const hauteurs = () => page.evaluate(() => [...document.querySelectorAll("path.bar")].map(e => +e.getBBox().height.toFixed(1)));
  const hPop = await hauteurs();
  await page.selectOption("#metricSelect", "unemployment");
  await page.waitForTimeout(900);
  const hChom = await hauteurs();
  const t4 = await page.evaluate(() => ({
    axe: [...document.querySelectorAll("#chart .axis-label")].map(t => t.textContent),
    noms: [...document.querySelectorAll("#chart .axis-x .tick text")].map(t => t.textContent),
    plusHaute: [...document.querySelectorAll("path.bar")].sort((a, b) => b.getBBox().height - a.getBBox().height)[0].dataset.wilaya,
    ecartTitre: document.querySelector("#deviationChart .axis-label").textContent,
  }));
  verifier("T4 : la liste déroulante met à jour les barres", hPop.join() !== hChom.join(), `${hPop.slice(0, 3)} -> ${hChom.slice(0, 3)}`);
  verifier("T4 : étiquettes des deux axes et 9 noms de wilayas", t4.axe.some(a => a.includes("%")) && t4.axe.includes("Wilaya") && t4.noms.length === 9, t4.axe.join(" | "));
  verifier("T4 : la barre la plus haute (chômage) est Tlemcen (14 %)", t4.plusHaute === "Tlemcen");
  verifier("T4 : la vue « écart à la moyenne » suit aussi l'indicateur", t4.ecartTitre.includes("percentage points"));
  await page.check("#sortBars");
  await page.waitForTimeout(900);
  const ordre = await page.evaluate(() => [...document.querySelectorAll("#chart .axis-x .tick")]
    .sort((a, b) => a.transform.baseVal.consolidate().matrix.e - b.transform.baseVal.consolidate().matrix.e).map(t => t.textContent));
  verifier("T4 : tri des barres par valeur", ordre[0] === "Tlemcen" && ordre[8] === "Ghardaia", ordre.join(", "));
  await capture("02_barres_chomage_trie.png", page.locator(".panel-charts"));
  await page.uncheck("#sortBars");
  await page.selectOption("#metricSelect", "population");
  await page.waitForTimeout(900);

  const onglets = await page.evaluate(() => [...document.querySelectorAll(".chart-tab")].map(t => t.dataset.view));
  let uneSeule = true;
  for (const v of onglets) {
    await vue(v);
    const visibles = await page.evaluate(() => [...document.querySelectorAll(".chart-view")].filter(e => !e.hidden).map(e => e.dataset.view));
    uneSeule = uneSeule && visibles.length === 1 && visibles[0] === v;
  }
  verifier("Vues : 8 onglets, une seule vue affichée à la fois", onglets.length === 8 && uneSeule, onglets.join(", "));

  await vue("pie");
  const t3 = await page.evaluate(() => {
    const parts = [...document.querySelectorAll("path.slice")].map(e => d3.select(e).datum());
    const total = d3.sum(APP.data, d => d.population);
    const ecart = Math.max(...parts.map(p => Math.abs((p.endAngle - p.startAngle) / (2 * Math.PI) - p.data.population / total)));
    return { n: parts.length, ecart };
  });
  verifier("T3 : 9 parts, angle proportionnel à la population", t3.n === 9 && t3.ecart < 0.01, `écart max ${t3.ecart.toFixed(4)} (padAngle)`);

  const pOran = await centre(page, "path.slice", "Oran");
  await page.mouse.click(pOran.x, pOran.y);
  await page.waitForTimeout(1400);
  await attendreCarte(page);
  let e = await etat(page);
  const toutesLesVues = nom => Object.values(e.parVue).every(v => v === nom);
  verifier("T5 : clic sur la part Oran -> Oran surligné dans les 7 vues, la carte et les mini-graphiques",
    e.sel === "Oran" && e.marqueur === "Oran" && toutesLesVues("Oran") && e.choisis.join() === "Oran", JSON.stringify(e.parVue));
  verifier("T5 : message de sélection unique mis à jour", e.message.includes("Oran") && e.message.includes("15.4%"));
  verifier("T5 : la carte zoome sur Oran", e.zoom >= 6.9 && Math.abs(e.centre[0] + 0.6417) < 0.05 && Math.abs(e.centre[1] - 35.6971) < 0.05, `zoom ${e.zoom}, centre ${e.centre}`);
  await page.mouse.move(5, 5);
  await page.waitForTimeout(500);
  await capture("03_selection_part_oran.png");

  await vue("bar");
  const bConst = await centre(page, "path.bar", "Constantine");
  await page.mouse.click(bConst.x, bConst.bas);
  await page.waitForTimeout(1400);
  await attendreCarte(page);
  e = await etat(page);
  verifier("T5 : clic sur la barre Constantine -> sélection liée + zoom", e.sel === "Constantine" && toutesLesVues("Constantine") && Math.abs(e.centre[0] - 6.6147) < 0.05);

  for (const [nomVue, sel, wilaya] of [["bubble", "#bubbleChart circle.mark", "Setif"], ["treemap", "#treemapChart rect.mark", "Algiers"],
    ["deviation", "rect.dev-bar", "Tlemcen"], ["parallel", "path.pc-hit", "Ghardaia"], ["table", "#dataTable tbody tr", "Blida"]]) {
    await vue(nomVue);
    if (nomVue === "bubble") await page.waitForTimeout(3000);
    if (nomVue === "parallel") {
      const p = await page.evaluate(n => {
        const hit = [...document.querySelectorAll("path.pc-hit")].find(x => x.closest("[data-wilaya]")?.dataset.wilaya === n || d3.select(x).datum().wilaya === n);
        const L = hit.getTotalLength(), q = hit.getPointAtLength(L * 0.83), m = hit.getScreenCTM();
        return { x: m.a * q.x + m.c * q.y + m.e, y: m.b * q.x + m.d * q.y + m.f };
      }, wilaya);
      await page.mouse.click(p.x, p.y);
    } else {
      const p = await centre(page, sel, wilaya);
      await page.mouse.click(p.x, p.y);
    }
    await page.waitForTimeout(1300);
    e = await etat(page);
    verifier(`T5 : vue « ${nomVue} » : clic sur ${wilaya} -> sélection dans toutes les vues`, e.sel === wilaya && toutesLesVues(wilaya), JSON.stringify(e.parVue));
    await page.mouse.move(5, 5);
    await page.waitForTimeout(300);
    await capture(`04_vue_${nomVue}.png`, page.locator(".panel-charts"));
  }
  await vue("pie");
  await page.waitForTimeout(300);
  await capture("04_vue_pie.png", page.locator(".panel-charts"));
  await page.keyboard.press("Escape");

  await vue("bubble");
  const bulles = async mode => {
    await page.click(`#bubbleModes button[data-mode=${mode}]`);
    await page.waitForTimeout(3500);
    return page.evaluate(() => {
      const b = [...document.querySelectorAll("g.bubble")].map(g => {
        const m = g.transform.baseVal.consolidate().matrix, r = +g.querySelector("circle").getAttribute("r");
        return { w: g.dataset.wilaya, x: m.e, y: m.f, r };
      });
      let chev = 0;
      for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) if (Math.hypot(b[i].x - b[j].x, b[i].y - b[j].y) < b[i].r + b[j].r - 0.5) chev++;
      return { b, chev };
    });
  };
  const enMouvement = await page.evaluate(() => new Promise(ok => {
    const pos = () => [...document.querySelectorAll("g.bubble")].map(g => g.getAttribute("transform")).join();
    document.querySelector('#bubbleModes button[data-mode="region"]').click();
    const avant = pos();
    setTimeout(() => ok(avant !== pos()), 300);
  }));
  verifier("Bulles : elles bougent quand on change de regroupement", enMouvement);
  const region = await bulles("region");
  const x = w => region.b.find(v => v.w === w).x;
  verifier("Bulles « par région » : Ouest à gauche, Est à droite, sans chevauchement",
    x("Oran") < x("Algiers") && x("Algiers") < x("Constantine") && region.chev === 0, `chevauchements ${region.chev}`);
  await capture("10_bulles_region.png", page.locator(".panel-charts"));
  const carteB = await bulles("map");
  const xb = w => carteB.b.find(v => v.w === w), ordreOK = xb("Tlemcen").x < xb("Oran").x && xb("Oran").x < xb("Algiers").x && xb("Setif").x < xb("Annaba").x;
  verifier("Bulles « sur la carte » (cartogramme de Dorling) : ordre ouest-est et nord-sud conservé, sans chevauchement",
    ordreOK && xb("Ghardaia").y > xb("Algiers").y && carteB.chev === 0, `chevauchements ${carteB.chev}`);
  await capture("11_bulles_carte_dorling.png", page.locator(".panel-charts"));
  await bulles("level");
  await capture("12_bulles_chomage.png", page.locator(".panel-charts"));
  const bAlg = await centre(page, "#bubbleChart circle.mark", "Algiers");
  await page.mouse.move(bAlg.x, bAlg.y);
  await page.mouse.down();
  await page.mouse.move(bAlg.x + 150, bAlg.y + 40, { steps: 8 });
  await page.waitForTimeout(400);
  const pendant = await centre(page, "#bubbleChart circle.mark", "Algiers");
  await page.mouse.up();
  await page.waitForTimeout(5000);
  const apres = await centre(page, "#bubbleChart circle.mark", "Algiers");
  const dPendant = Math.hypot(pendant.x - bAlg.x, pendant.y - bAlg.y), dApres = Math.hypot(apres.x - bAlg.x, apres.y - bAlg.y);
  verifier("Bulles : glisser une bulle la déplace, elle revient vers son groupe au relâchement",
    dPendant > 140 && await page.evaluate(() => {
      const n = APP.bubbles.nodes.find(x => x.d.wilaya === "Algiers"), t = APP.bubbles.target(n);
      const groupe = APP.bubbles.nodes.filter(x => APP.bubbles.target(x) === t);
      return Math.hypot(n.x - t.x, n.y - t.y) < Math.sqrt(d3.sum(groupe, x => (x.r + 2.5) ** 2));
    }), `pendant ${dPendant.toFixed(0)} px (pointeur : 155 px), après ${dApres.toFixed(0)} px du point de départ`);
  await page.click(`#bubbleModes button[data-mode=all]`);
  await page.keyboard.press("Escape");

  await page.fill("#searchInput", "anna");
  await page.press("#searchInput", "Enter");
  await page.waitForTimeout(1400);
  verifier("Recherche : « anna » + Entrée sélectionne Annaba et zoome", (await etat(page)).sel === "Annaba");
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(300);
  const gauche = (await etat(page)).sel;
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(300);
  verifier("Flèches : ← = wilaya voisine à l'ouest (Constantine), → → = boucle vers l'ouest (Tlemcen)", gauche === "Constantine" && (await etat(page)).sel === "Tlemcen", `${gauche}, ${(await etat(page)).sel}`);
  await page.keyboard.press("Escape");
  await page.click("#tourButton");
  await page.waitForTimeout(800);
  const tour1 = (await etat(page)).sel;
  await page.waitForTimeout(3400);
  const tour2 = (await etat(page)).sel;
  await page.mouse.move(5, 5);
  await capture("13_tour_guide.png");
  await page.click("#tourButton");
  verifier("Tour guidé : Tlemcen puis Oran (ouest -> est), le bouton l'arrête", tour1 === "Tlemcen" && tour2 === "Oran" &&
    (await page.textContent("#tourButton")).includes("Tour"), `${tour1} -> ${tour2}`);
  await page.keyboard.press("Escape");
  e = await etat(page);
  verifier("T5 : Échap efface la sélection partout", e.sel === null && e.choisis.length === 0);

  await page.click("#resetButton");
  await page.waitForTimeout(1300);
  await attendreCarte(page);
  await page.waitForTimeout(600);
  await page.evaluate(() => { APP.lens.enabled = false; });
  const pBej = await ecran(page, "Bejaia");
  await page.mouse.click(pBej.x, pBej.y);
  await page.waitForTimeout(800);
  e = await etat(page);
  verifier("T5 : clic sur le marqueur Bejaia -> sélection dans toutes les vues", e.sel === "Bejaia" && toutesLesVues("Bejaia"), `sélection : ${e.sel}`);
  await page.keyboard.press("Escape");
  await page.evaluate(() => { APP.lens.enabled = true; });

  await page.evaluate(() => { APP.view.goTo({ center: [5, 36], zoom: 6.5 }, { duration: 1500 }); });
  await page.waitForTimeout(600);
  const decalage = await page.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(() => {
    const v = APP.nodes.filter(n => n.onScreen);
    ok({ ecart: Math.max(...v.map(n => { const s = APP.view.toScreen(n.point); return Math.hypot(s.x - n.px, s.y - n.py); })), enMouvement: !APP.view.stationary });
  }))));
  verifier("T6 : pendant l'animation, les mini-graphiques suivent la carte (écart < 2 px)", decalage.ecart < 2, `${decalage.ecart.toFixed(2)} px, animation en cours : ${decalage.enMouvement}`);
  await page.click("#resetButton");
  await page.waitForTimeout(1300);
  await attendreCarte(page);
  await page.waitForTimeout(800);

  await page.mouse.move(5, 5);
  await page.waitForTimeout(300);
  verifier("T6 : 9 mini bar charts (18 barres) sur la carte",
    (await page.locator("g.mini-chart").count()) === 9 && (await page.locator("g.mini-chart rect.mbar").count()) === 18);
  await capture("05_carte_sans_loupe.png", page.locator(".map-wrap"));

  const pA = await ecran(page, "Algiers"), pBl = await ecran(page, "Blida");
  const foyer = { x: (pA.x + pBl.x) / 2 + 30, y: (pA.y + pBl.y) / 2 + 40 };
  await page.mouse.move(foyer.x - 60, foyer.y + 60);
  await page.mouse.move(foyer.x, foyer.y, { steps: 6 });
  await page.waitForTimeout(2500);
  const loupe = await page.evaluate(() => {
    const L = APP.lens, f = L.focus;
    const facteur = APP.view.scale / APP.lensView.scale;
    const c = APP.view.toMap({ x: f[0], y: f[1] }), s = APP.lensView.toScreen(c);
    const cv = document.getElementById("lensCanvas");
    const tmp = document.createElement("canvas"); tmp.width = cv.width; tmp.height = cv.height;
    const ctx = tmp.getContext("2d"); ctx.drawImage(cv, 0, 0);
    const r = window.devicePixelRatio;
    const alpha = (x, y) => ctx.getImageData(Math.round(x * r), Math.round(y * r), 1, 1).data[3];
    let allerRetour = 0, repli = 0, precedent = -1;
    for (let i = 0; i <= 200; i++) {
      const d = (i / 200) * L.radius * 0.999;
      const p = APP.fisheye.forward(f[0] + d, f[1]);
      const q = APP.fisheye.inverse(p.x, p.y);
      allerRetour = Math.max(allerRetour, Math.abs(q.x - (f[0] + d)));
      if (p.x - f[0] < precedent - 1e-9) repli++;
      precedent = p.x - f[0];
    }
    const bord = APP.fisheye.forward(f[0] + L.radius - 1e-6, f[1]).x - (f[0] + L.radius);
    const v = APP.nodes.filter(n => n.onScreen);
    let chev = 0;
    for (let i = 0; i < v.length; i++) for (let j = i + 1; j < v.length; j++) {
      if (!v[i].inLens && !v[j].inLens) continue;
      const A = APP.chartBox(v[i]), B = APP.chartBox(v[j]);
      if (Math.min(A.x1, B.x1) > Math.max(A.x0, B.x0) + 0.5 && Math.min(A.y1, B.y1) > Math.max(A.y0, B.y0) + 0.5) chev++;
    }
    return {
      visible: cv.style.visibility, facteur: +facteur.toFixed(3), centreSource: [s.x - APP.lensView.width / 2, s.y - APP.lensView.height / 2].map(x => +x.toFixed(1)),
      alphaCentre: alpha(f[0], f[1]), alphaLoin: alpha(f[0] + L.radius + 40, f[1]), allerRetour, repli, bord,
      grossis: v.filter(n => n.inLens).map(n => `${n.d.wilaya} x${n.m.toFixed(2)}`), chev, etiquetes: v.filter(n => n.labelled).length,
    };
  });
  verifier("T6 : la loupe dessine la carte (opaque dedans, transparente dehors)", loupe.visible === "visible" && loupe.alphaCentre === 255 && loupe.alphaLoin < 60, `alpha centre ${loupe.alphaCentre}, dehors ${loupe.alphaLoin}`);
  verifier("T6 : la carte sous la loupe est une vraie carte zoomée (vue-source ×3, centrée sous le pointeur)", Math.abs(loupe.facteur - 3) < 0.01 && Math.hypot(...loupe.centreSource) < 2, `facteur ${loupe.facteur}, décalage ${loupe.centreSource}`);
  verifier("T6 : fisheye inversible, monotone et continu au bord de la loupe", loupe.allerRetour < 1e-6 && loupe.repli === 0 && Math.abs(loupe.bord) < 1e-3, `aller-retour ${loupe.allerRetour.toExponential(1)} px`);
  verifier("T6 : les mini-graphiques sous la loupe sont grossis et étiquetés", loupe.grossis.length >= 2 && loupe.etiquetes >= 2, loupe.grossis.join(", "));
  verifier("T6 : aucun chevauchement des mini-graphiques dans la loupe", loupe.chev === 0, `${loupe.chev} paires`);
  await capture("06_fisheye_alger_blida.png", page.locator(".map-wrap"));

  const marqueurGrossi = await page.evaluate(() => {
    const n = APP.nodes.find(x => x.d.wilaya === "Blida");
    const r = document.getElementById("mapWrap").getBoundingClientRect();
    return { x: r.left + n.mx, y: r.top + n.my, inLens: n.inLens, m: n.m };
  });
  await page.evaluate(() => { APP.lens.frozen = true; });
  await page.mouse.move(marqueurGrossi.x, marqueurGrossi.y, { steps: 3 });
  await page.mouse.click(marqueurGrossi.x, marqueurGrossi.y);
  await page.waitForTimeout(800);
  e = await etat(page);
  verifier("T6 : clic sur le marqueur Blida grossi dans la loupe -> Blida sélectionné", marqueurGrossi.inLens && e.sel === "Blida", `grossissement ${marqueurGrossi.m.toFixed(2)}, sélection ${e.sel}`);
  await page.evaluate(() => { APP.lens.frozen = false; });
  await page.keyboard.press("Escape");

  await page.fill("#lensMagnification", "6");
  await page.dispatchEvent("#lensMagnification", "input");
  const pS = await ecran(page, "Setif"), pBe = await ecran(page, "Bejaia");
  await page.mouse.move((pS.x + pBe.x) / 2 - 10, (pS.y + pBe.y) / 2 + 10, { steps: 8 });
  await page.waitForTimeout(2500);
  await capture("07_fisheye_bejaia_setif_x6.png", page.locator(".map-wrap"));
  await page.fill("#lensMagnification", "4");
  await page.dispatchEvent("#lensMagnification", "input");

  const carte = () => page.evaluate(() => {
    const g = [...document.querySelectorAll("g.mini-chart")].find(x => x.dataset.wilaya === "Setif");
    const b = g.querySelector(".card").getBoundingClientRect();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  });
  for (let essai = 0; essai < 6 && !(await page.evaluate(() => APP.lens.frozen)); essai++) {
    const c = await carte();
    await page.mouse.move(c.x, c.y, { steps: 2 });
    await page.waitForTimeout(150);
  }
  const c2 = await carte();
  await page.mouse.move(c2.x + 3, c2.y + 3, { steps: 2 });
  await page.waitForTimeout(200);
  const c3 = await carte();
  verifier("T6 : le mini-graphique survolé reste immobile sous le pointeur", Math.hypot(c3.x - c2.x, c3.y - c2.y) < 0.5, `${Math.hypot(c3.x - c2.x, c3.y - c2.y).toFixed(2)} px`);
  await page.mouse.click(c3.x, c3.y);
  await page.waitForTimeout(1400);
  await attendreCarte(page);
  e = await etat(page);
  verifier("T6 : clic sur un mini bar chart -> sélection liée + zoom", e.sel === "Setif" && toutesLesVues("Setif") && e.zoom >= 6.9);
  await page.mouse.move(5, 5);
  await page.waitForTimeout(500);
  await capture("08_selection_setif_zoom.png");

  await page.keyboard.press("f");
  await page.mouse.move(c3.x - 200, c3.y + 150, { steps: 3 });
  await page.waitForTimeout(300);
  verifier("T6 : la touche F désactive la loupe", await page.evaluate(() => !APP.lens.enabled && document.getElementById("lensCanvas").style.visibility === "hidden"));
  await page.keyboard.press("f");
  await page.keyboard.press("Escape");

  await page.click("#resetButton");
  await page.waitForTimeout(1300);
  await attendreCarte(page);
  await vue("compare");
  await page.dragAndDrop('.chip[data-name="Oran"]', '.slot[data-slot="0"]');
  await page.waitForTimeout(700);
  const seul = await page.evaluate(() => ({ b: document.querySelector('.slot[data-slot="1"]').textContent, faits: document.getElementById("compareFacts").textContent }));
  verifier("Comparer : glisser la pastille Oran dans A -> Oran comparé à la moyenne", seul.b.includes("average") && seul.faits.includes("average"), seul.faits.slice(0, 80));
  await page.mouse.move(5, 5);
  await page.waitForTimeout(300);
  const ann = await page.evaluate(() => {
    const g = [...document.querySelectorAll("g.mini-chart")].find(x => x.dataset.wilaya === "Constantine");
    const b = g.querySelector(".card").getBoundingClientRect();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  });
  const slotB = await page.locator('.slot[data-slot="1"]').boundingBox();
  await page.mouse.move(ann.x, ann.y, { steps: 2 });
  await page.waitForTimeout(150);
  const ann2 = await page.evaluate(() => {
    const g = [...document.querySelectorAll("g.mini-chart")].find(x => x.dataset.wilaya === "Constantine");
    const b = g.querySelector(".card").getBoundingClientRect();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  });
  await page.mouse.move(ann2.x, ann2.y);
  await page.mouse.down();
  await page.mouse.move(ann2.x + 40, ann2.y + 10, { steps: 4 });
  await page.mouse.move(slotB.x + slotB.width / 2, slotB.y + slotB.height / 2, { steps: 15 });
  await capture("14_glisser_depuis_la_carte.png");
  await page.mouse.up();
  await page.waitForTimeout(1600);
  await attendreCarte(page);
  const duel = await page.evaluate(() => ({
    a: document.querySelector('.slot[data-slot="0"]').textContent.trim(),
    b: document.querySelector('.slot[data-slot="1"]').textContent.trim(),
    faits: document.getElementById("compareFacts").textContent,
    ligne: APP.view.map.layers.find(l => l.title === "Comparison line").graphics.length,
    badges: [...document.querySelectorAll(".compare-badge")].filter(b => b.style.display !== "none").map(b => b.textContent).sort().join(),
    barres: [...document.querySelectorAll(".bf-a, .bf-b")].filter(r => +r.getAttribute("width") > 0).length,
    sel: APP.getSelected(),
  }));
  verifier("Comparer : glisser le mini-graphique Constantine depuis la carte dans B", duel.a.includes("Oran") && duel.b.includes("Constantine") && duel.sel === null, `${duel.a} / ${duel.b}`);
  verifier("Comparer : graphique papillon, phrases (rapport, écart, distance), ligne + distance sur la carte, badges A/B",
    duel.barres === 8 && /1\.7×/.test(duel.faits) && duel.faits.includes("pts") && duel.faits.includes("km") && duel.ligne === 2 && duel.badges === "A,B",
    duel.faits);
  await page.mouse.move(5, 5);
  await page.waitForTimeout(400);
  await capture("15_comparaison.png");
  await page.click("#swapCompare");
  await page.waitForTimeout(300);
  const inv = await page.evaluate(() => document.querySelector('.slot[data-slot="0"]').textContent.includes("Constantine"));
  await vue("bar");
  const bTl = await centre(page, "path.bar", "Tlemcen");
  await page.keyboard.down("Shift");
  await page.mouse.click(bTl.x, bTl.bas);
  await page.keyboard.up("Shift");
  await page.waitForTimeout(900);
  const maj = await page.evaluate(() => ({ vue: APP.getView(), b: document.querySelector('.slot[data-slot="1"]').textContent, sel: APP.getSelected() }));
  verifier("Comparer : ⇄ inverse A et B ; Maj + clic sur la barre Tlemcen la met dans B (sans la sélectionner)",
    inv && maj.vue === "compare" && maj.b.includes("Tlemcen") && maj.sel === null, JSON.stringify(maj));
  await page.click("#clearCompare");
  await page.evaluate(() => APP.selectWilaya("Algiers"));
  await page.click("#selectionInfo [data-compare]");
  await page.waitForTimeout(500);
  verifier("Comparer : le bouton « ⇄ Compare » de la sélection met Algiers dans A",
    await page.evaluate(() => document.querySelector('.slot[data-slot="0"]').textContent.includes("Algiers")));

  verifier("Aucune erreur JavaScript dans la console", erreurs.length === 0, erreurs.slice(0, 3).join(" | "));

  const bilan = { date: new Date().toISOString(), navigateur: navigateur.version(), reussis: resultats.filter(r => r.ok).length, total: resultats.length, resultats };
  fs.writeFileSync(path.join(CAPTURES, "resultats_tests.json"), JSON.stringify(bilan, null, 2), "utf-8");
  console.log(`\n${bilan.reussis} / ${bilan.total} tests réussis. Captures dans ${CAPTURES}`);
  await navigateur.close();
  serveur.close();
  process.exitCode = bilan.reussis === bilan.total ? 0 : 1;
})().catch(err => { console.error(err); serveur.close(); process.exit(1); });
