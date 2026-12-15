/* Simulateur prix mobile : tout se passe dans le navigateur.
 * - window.CATALOGUE : prix publics collectés sur boutique.orange.fr (scripts/scrape.py)
 * - localStorage "spm-prix" : prix saisis en boutique (comptant, déjà client, par forfait).
 *   Ils restent sur ce PC et ne sont jamais envoyés ailleurs.
 */
(function () {
  "use strict";
  const DATA = window.CATALOGUE || { telephones: [], forfaits: {} };
  const STORE = "spm-prix";
  const $ = (id) => document.getElementById(id);
  const eur = (n) => n == null ? "—" : n.toLocaleString("fr-FR", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }) + " €";
  const eur2 = (n) => n.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const PLAN_LABEL = { "200go": "Forfait 200 Go 5G+", "300go": "Forfait 300 Go 5G+" };
  const ENGAGEMENT = 24;

  let saisis = {};
  try { saisis = JSON.parse(localStorage.getItem(STORE) || "{}"); } catch (e) { saisis = {}; }
  const save = () => localStorage.setItem(STORE, JSON.stringify(saisis));

  // Regroupe les capacités par modèle
  const models = new Map();
  for (const t of DATA.telephones) {
    const k = t.brand + "|" + t.model;
    if (!models.has(k)) models.set(k, { key: k, brand: t.brand, model: t.model, versions: [] });
    models.get(k).versions.push(t);
  }
  for (const m of models.values()) m.versions.sort((a, b) => a.capaciteGo - b.capaciteGo);

  // Taux de référence pour estimer un financement sur un prix saisi :
  // le couple TAEG / taux nominal sur 24 mois le plus fréquent sur orange.fr.
  const ref = (() => {
    const count = new Map();
    for (const t of DATA.telephones) for (const f of t.financement || []) {
      if (f.mois === ENGAGEMENT && f.taeg > 0) {
        const k = f.taeg + "|" + f.tauxNominal;
        count.set(k, (count.get(k) || 0) + 1);
      }
    }
    const best = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
    if (!best) return null;
    const [taeg, nom] = best[0].split("|").map(Number);
    return { taeg, tauxNominal: nom };
  })();

  const state = { model: null, idx: 0, client: "nouveau", plan: "200go", marque: "Toutes", q: "" };
  const vkey = (v) => v.brand + "|" + v.model + "|" + v.capacite;
  const field = () => (state.client === "nouveau" ? "n" : "e") + state.plan.slice(0, 3);

  // ---------- Catalogue ----------
  function renderBrands() {
    const brands = ["Toutes", ...new Set([...models.values()].map((m) => m.brand))];
    $("marques").innerHTML = brands.map((b) => `<button class="${b === state.marque ? "on" : ""}" data-b="${esc(b)}">${esc(b)}</button>`).join("");
  }
  function renderGrid() {
    const q = state.q.trim().toLowerCase();
    const list = [...models.values()].filter((m) =>
      (state.marque === "Toutes" || m.brand === state.marque) &&
      (!q || (m.brand + " " + m.model).toLowerCase().includes(q)));
    $("grille").innerHTML = list.map((m) => {
      const min = Math.min(...m.versions.map((v) => v.prixAvecForfaitNouveauClient));
      const img = m.versions.find((v) => v.image)?.image;
      return `<button class="tile" data-k="${esc(m.key)}">
        ${img ? `<img loading="lazy" src="${esc(img)}" alt="">` : ""}
        <span class="b">${esc(m.brand)}</span>
        <span class="n">${esc(m.model)}</span>
        <span class="p">${m.versions.map((v) => esc(v.capacite)).join(" · ")}</span>
        <span class="p">dès ${eur(min)} avec forfait</span>
      </button>`;
    }).join("") || `<p class="muted">Aucun téléphone trouvé.</p>`;
  }

  // ---------- Calculs ----------
  function planCost(plan) {
    const f = DATA.forfaits[plan];
    if (!f) return null;
    const d = f.dureePromo && f.prixApres ? Math.min(f.dureePromo, ENGAGEMENT) : 0;
    const total = d ? f.prix * d + f.prixApres * (ENGAGEMENT - d) : f.prix * ENGAGEMENT;
    return { ...f, d, total };
  }

  function phoneWithPlan(v) {
    const s = saisis[vkey(v)] || {};
    const val = s[field()];
    if (val != null && val !== "") return { prix: Number(val), source: "saisi" };
    if (state.client === "nouveau") return { prix: v.prixAvecForfaitNouveauClient, source: "orange" };
    return null;
  }

  function financing(v, p) {
    if (!p || p.prix <= 0) return null;
    if (p.source === "orange") {
      const f = (v.financement || []).find((x) => x.mois === ENGAGEMENT);
      if (f) return { ...f, exact: true };
      return null; // orange.fr ne propose pas de financement sur 24 mois pour ce prix
    }
    if (!ref) return null;
    const r = ref.tauxNominal / 100 / 12, n = ENGAGEMENT;
    const m = r ? (p.prix * r) / (1 - Math.pow(1 + r, -n)) : p.prix / n;
    const mens = Math.round(m * 100) / 100;
    return { mois: n, mensualite: mens, taeg: ref.taeg, tauxNominal: ref.tauxNominal, totalDu: Math.round(mens * n * 100) / 100, montantFinance: p.prix, exact: false };
  }

  // ---------- Simulation ----------
  function openModel(k) {
    state.model = models.get(k);
    state.idx = 0;
    $("catalogue").hidden = true;
    $("simulation").hidden = false;
    window.scrollTo(0, 0);
    render();
  }

  function render() {
    const m = state.model;
    const v = m.versions[state.idx];
    const s = saisis[vkey(v)] || {};
    $("photo").src = v.image || "";
    $("marque").textContent = m.brand;
    $("modele").textContent = m.model + " " + v.capacite;
    $("capacites").innerHTML = m.versions.map((x, i) => `<button class="${i === state.idx ? "on" : ""}" data-i="${i}">${esc(x.capacite)}</button>`).join("");
    for (const b of $("typeClient").children) b.classList.toggle("on", b.dataset.v === state.client);
    for (const b of $("forfait").children) b.classList.toggle("on", b.dataset.v === state.plan);

    const plan = planCost(state.plan);
    const p = phoneWithPlan(v);
    const fin = financing(v, p);
    const clientTxt = state.client === "nouveau" ? "nouveau client" : "déjà client";
    const planTxt = plan ? (plan.d
      ? `${eur2(plan.prix)}/mois pendant ${plan.d} mois, puis ${eur2(plan.prixApres)}/mois`
      : `${eur2(plan.prix)}/mois`) : "prix du forfait indisponible";

    // 1. Comptant
    const comptant = s.comptant != null && s.comptant !== "" ? Number(s.comptant) : null;
    $("c-comptant").innerHTML = `<h3>Téléphone seul</h3>
      ${comptant != null ? `<div class="big">${eur(comptant)}</div><span class="tag">Prix saisi en boutique</span>`
        : `<div class="missing">Prix à vérifier</div><span class="tag warn">Non saisi</span>`}
      <p class="note">Paiement comptant, sans forfait ni engagement.</p>`;

    // 2. Avec forfait
    let c2 = `<h3>Avec ${PLAN_LABEL[state.plan]}</h3>`;
    if (p) {
      c2 += `<div class="big">${eur(p.prix)} <small>le téléphone</small></div>
        ${p.source === "orange"
          ? `<span class="tag">Prix orange.fr ${clientTxt}</span><p class="note">Prix affiché sur orange.fr avec un forfait éligible : le site ne précise pas lequel. Saisissez le prix exact par forfait en mode conseiller.</p>`
          : `<span class="tag">Prix saisi en boutique · ${clientTxt}</span>`}
        ${v.promo && p.source === "orange" ? `<p class="note">${esc(v.promo)}${v.promoFin ? " jusqu'au " + esc(v.promoFin) : ""} (au lieu de ${eur(v.prixAvecForfaitSansPromo)})</p>` : ""}
        <div class="line"><span>Forfait</span><b>${planTxt}</b></div>
        <div class="line"><span>Engagement</span><b>${plan && plan.engagementMois ? plan.engagementMois : ENGAGEMENT} mois</b></div>
        ${plan ? `<div class="tot"><span>Coût total sur ${ENGAGEMENT} mois</span><b>${eur2(p.prix + plan.total)}</b></div>` : ""}`;
    } else {
      c2 += `<div class="missing">Prix à vérifier</div><span class="tag warn">Prix ${clientTxt} non saisi</span>
        <div class="line"><span>Forfait</span><b>${planTxt}</b></div>`;
    }
    $("c-forfait").innerHTML = c2;

    // 3. Forfait + financement
    let c3 = `<h3>Forfait + téléphone en ${ENGAGEMENT} fois</h3>`;
    if (p && fin && plan) {
      const m1 = fin.mensualite + plan.prix;
      c3 += `<div class="big">${eur2(m1)} <small>/ mois</small></div>
        ${plan.d ? `<p class="note">pendant ${plan.d} mois, puis <b>${eur2(fin.mensualite + plan.prixApres)}/mois</b></p>` : ""}
        <div class="line"><span>Téléphone</span><b>${ENGAGEMENT} × ${eur2(fin.mensualite)}</b></div>
        <div class="line"><span>Forfait</span><b>${planTxt}</b></div>
        <div class="line"><span>Montant financé</span><b>${eur2(fin.montantFinance)}</b></div>
        <div class="line"><span>TAEG fixe</span><b>${fin.taeg.toLocaleString("fr-FR")} %</b></div>
        <div class="line"><span>Coût du crédit</span><b>${eur2(fin.totalDu - fin.montantFinance)}</b></div>
        <div class="line"><span>Montant total dû (crédit)</span><b>${eur2(fin.totalDu)}</b></div>
        <span class="tag ${fin.exact ? "" : "warn"}">${fin.exact ? "Conditions orange.fr" : "Estimation au taux orange.fr le plus courant"}</span>`;
    } else if (p && plan && p.prix > 0) {
      c3 += `<div class="missing">Non proposé</div><p class="note">orange.fr n'affiche pas de financement sur ${ENGAGEMENT} mois pour ce prix.</p>`;
    } else if (p && p.prix === 0) {
      c3 += `<div class="big">${eur2(plan ? plan.prix : 0)} <small>/ mois</small></div><p class="note">Téléphone à 0 € : rien à financer, seul le forfait est payé.</p>`;
    } else {
      c3 += `<div class="missing">Prix à vérifier</div><p class="note">Saisissez d'abord le prix avec forfait.</p>`;
    }
    $("c-financement").innerHTML = c3;

    renderSaisie(v, s);
    const date = DATA.misAJour ? new Date(DATA.misAJour).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" }) : "?";
    $("mentions").innerHTML = `Un crédit vous engage et doit être remboursé. Vérifiez vos capacités de remboursement avant de vous engager.
      Crédit affecté à l'achat du téléphone, sous réserve d'acceptation par le prêteur, BNP Paribas Personal Finance.
      Simulation indicative : prix publics relevés sur boutique.orange.fr le ${esc(date)} ; les prix marqués « saisi en boutique » ont été saisis sur ce poste.
      Seuls les prix et conditions confirmés lors de la commande font foi.`;
  }

  function renderSaisie(v, s) {
    const box = $("saisie");
    box.hidden = !$("modeConseiller").checked;
    if (box.hidden) return;
    const f = (id, label) => `<label>${label}<input type="number" min="0" step="0.01" data-f="${id}" value="${s[id] ?? ""}" placeholder="—"></label>`;
    box.innerHTML = `<h4>Prix saisis pour ${esc(v.brand + " " + v.model + " " + v.capacite)}</h4>
      <p class="note" style="margin-bottom:10px">Repère orange.fr : ${eur(v.prixAvecForfaitNouveauClient)} avec forfait éligible, nouveau client. Ces prix restent sur ce PC.</p>
      <div class="fields">
        ${f("comptant", "Téléphone seul")}
        ${f("n200", "200 Go · nouveau client")}
        ${f("e200", "200 Go · déjà client")}
        ${f("n300", "300 Go · nouveau client")}
        ${f("e300", "300 Go · déjà client")}
      </div>`;
  }

  // ---------- Événements ----------
  $("marques").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    state.marque = b.dataset.b; renderBrands(); renderGrid();
  });
  $("recherche").addEventListener("input", (e) => { state.q = e.target.value; renderGrid(); });
  $("grille").addEventListener("click", (e) => { const t = e.target.closest(".tile"); if (t) openModel(t.dataset.k); });
  $("retour").addEventListener("click", () => { $("simulation").hidden = true; $("catalogue").hidden = false; });
  $("capacites").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { state.idx = +b.dataset.i; render(); } });
  $("typeClient").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { state.client = b.dataset.v; render(); } });
  $("forfait").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { state.plan = b.dataset.v; render(); } });
  $("modeConseiller").addEventListener("change", () => { if (state.model) render(); });
  $("saisie").addEventListener("change", (e) => {
    const i = e.target.closest("input[data-f]"); if (!i) return;
    const v = state.model.versions[state.idx], k = vkey(v);
    saisis[k] = saisis[k] || {};
    if (i.value === "") delete saisis[k][i.dataset.f]; else saisis[k][i.dataset.f] = Number(i.value);
    save(); render();
  });
  $("exporter").addEventListener("click", () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(saisis, null, 1)], { type: "application/json" }));
    a.download = "prix-saisis.json"; a.click();
  });
  $("importer").addEventListener("change", async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { Object.assign(saisis, JSON.parse(await f.text())); save(); if (state.model) render(); alert("Prix importés."); }
    catch (err) { alert("Fichier illisible."); }
  });

  const d = DATA.misAJour ? new Date(DATA.misAJour) : null;
  $("maj").textContent = d ? `Prix orange.fr relevés le ${d.toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" })} · ${DATA.telephones.length} téléphones` : "Aucune donnée de prix";
  renderBrands(); renderGrid();
})();
