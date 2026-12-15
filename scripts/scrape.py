#!/usr/bin/env python3
"""Collecte les prix PUBLICS des téléphones neufs sur boutique.orange.fr.

Ne lit que des pages publiques autorisées par robots.txt :
  - les plans du site (sitemap*.xml)
  - les fiches produit /mobile/details/...
  - les fiches forfait /mobile/offre/forfait-200go-5g-plus et -300go-

Aucune connexion à un compte, aucune API interne.
Écrit data/catalogue.json et data/catalogue.js (même contenu, pour ouvrir la
page en double-cliquant sur index.html sans serveur).
"""
import datetime as dt
import html
import json
import os
import re
import sys
import time
import urllib.request

BASE = "https://boutique.orange.fr"
UA = "Mozilla/5.0 (compatible; simulateur-prix-mobile/1.0)"
DELAY = 1.0  # secondes entre deux pages, pour ne pas charger le site
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "data")

# Préfixes d'URL des marques demandées (téléphones neufs uniquement)
BRANDS = {
    "apple-iphone": "Apple", "iphone": "Apple",
    "samsung-galaxy": "Samsung", "sasmung-galaxy": "Samsung",
    "xiaomi": "Xiaomi",
    "motorola": "Motorola", "moto-": "Motorola",
    "honor": "Honor",
}
EXCLUDE = re.compile(r"[ée]tat|reconditionn", re.I)

PLANS = {
    "200go": "/mobile/offre/forfait-200go-5g-plus",
    "300go": "/mobile/offre/forfait-300go-5g-plus",
}


def get(url, tries=3):
    last = None
    for n in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "fr-FR"})
            with urllib.request.urlopen(req, timeout=40) as r:
                return r.status, r.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            return e.code, ""
        except Exception as e:  # réseau
            last = e
            time.sleep(3 * (n + 1))
    raise RuntimeError(f"{url}: {last}")


def brand_of(slug):
    for p, b in BRANDS.items():
        if slug.startswith(p):
            return b
    return None


def list_phone_urls():
    _, idx = get(BASE + "/sitemap.xml")
    maps = [u for u in re.findall(r"<loc>([^<]+)</loc>", idx) if "mobiles" in u]
    urls = []
    for m in maps:
        _, x = get(m)
        urls += re.findall(r"<loc>([^<]+)</loc>", x)
        time.sleep(DELAY)
    out = []
    for u in dict.fromkeys(urls):
        if "/mobile/details/" not in u or EXCLUDE.search(u):
            continue
        slug = u.rsplit("/", 1)[1]
        if brand_of(slug):
            out.append(u)
    return out


def json_array_after(s, key):
    i = s.find(f'"{key}":[')
    if i < 0:
        return None
    i = s.index("[", i)
    depth, instr, esc = 0, False, False
    for j in range(i, len(s)):
        c = s[j]
        if instr:
            if esc:
                esc = False
            elif c == "\\":
                esc = True
            elif c == '"':
                instr = False
            continue
        if c == '"':
            instr = True
        elif c == "[":
            depth += 1
        elif c == "]":
            depth -= 1
            if depth == 0:
                return json.loads(s[i:j + 1])
    return None


def base_name(name):
    n = re.sub(r"\s*\d+\s*(?:Go|To)\b", "", name, flags=re.I)
    n = re.sub(r"\s*5G\+", "", n)
    n = re.sub(r"^(Apple|HONOR|Honor|Xiaomi|Motorola|Samsung)\s+", "", n)
    return re.sub(r"\s{2,}", " ", n).strip(" -")


def clean_models(versions):
    """Nom du modèle sans la couleur.

    Toutes les versions d'une même fiche sont le même modèle : le nom commun
    à leurs couleurs est le début de nom qu'elles partagent.
    """
    names = [base_name(v.get("name", "")) for v in versions]
    colors = {(v.get("color") or {}).get("colorName", "").lower() for v in versions}
    out = []
    for v, n in zip(versions, names):
        c = (v.get("color") or {}).get("colorName") or ""
        m = re.sub(r"\s+" + re.escape(c) + r"\b.*$", "", n, flags=re.I) if c else n
        out.append(m)
    if len(colors) > 1:
        words = [n.split() for n in names]
        common = []
        for ws in zip(*words):
            if len(set(w.lower() for w in ws)) == 1:
                common.append(ws[0])
            else:
                break
        if common:
            pref = " ".join(common)
            out = [pref if len(pref) <= len(m) else m for m in out]
    # retire un mot de couleur resté en fin de nom (ex. "Absolu", "Bleu Nuit")
    return [re.sub(r"\s+(Absolu|absolu|Bleu Nuit|Noir|Bleu|Rose|Vert|Blanc|Gris)$", "", m) for m in out]


def parse_phone_page(s):
    s = html.unescape(s)
    versions = json_array_after(s, "allVersions") or []
    m = re.search(r'"brand":\{"name":"([^"]+)"', s)
    brand = m.group(1) if m else None
    versions = [v for v in versions if not EXCLUDE.search(v.get("name", "") + (v.get("seoId") or ""))]
    models = clean_models(versions)
    res = []
    for v, model in zip(versions, models):
        det = v.get("versionIntentionDetails") or {}
        price = ((det.get("price") or {}).get("price")) or {}
        cap = None
        for var in v.get("variants") or []:
            if var.get("valueAsInt"):
                cap = var["valueAsInt"]
        if price.get("totalPriceWithPromo") is None or cap is None:
            continue
        cap_label = next((var.get("value") for var in v.get("variants") or [] if var.get("valueAsInt")), f"{cap} Go")
        color = (v.get("color") or {}).get("colorName") or ""
        imgs = v.get("images") or []
        promo = (det.get("price") or {}).get("promotion") or {}
        pxf = [
            {
                "mois": p["duration"],
                "mensualite": p["monthlyAmountInCents"] / 100,
                "taeg": p.get("taegRate"),
                "tauxNominal": p.get("nominalRate"),
                "totalDu": p["totalAmountWithFeesInCents"] / 100,
                "montantFinance": p.get("fundingAmount", 0) / 100,
            }
            for p in price.get("versionPxfData") or []
            if p.get("duration") and p.get("monthlyAmountInCents")
        ]
        res.append({
            "seoId": v.get("seoId"),
            "brand": brand,
            "model": model,
            "capacite": cap_label,
            "capaciteGo": cap * 1024 if "To" in str(cap_label) and cap < 16 else cap,
            "couleur": color,
            "enStock": det.get("inStock"),
            "image": imgs[0].get("src") if imgs else None,
            "offre": det.get("offerId"),
            "prixAvecForfaitNouveauClient": price["totalPriceWithPromo"] / 100,
            "prixAvecForfaitSansPromo": (price.get("totalPriceWithoutPromo") or price["totalPriceWithPromo"]) / 100,
            "promo": re.sub(r"<[^>]+>", "", promo.get("label") or "") or None,
            "promoFin": promo.get("endDate"),
            "financement": pxf,
            "url": f"{BASE}/mobile/details/{v.get('seoId')}",
        })
    return res


def parse_plan(s):
    t = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s)))
    m = re.search(r"(\d+[.,]\d{2})€/mois pendant (\d+) mois puis (\d+[.,]\d{2})€/mois", t)
    eng = re.search(r"[Ee]ngagement (\d+) mois", t)
    if m:
        p1, d1, p2 = float(m.group(1).replace(",", ".")), int(m.group(2)), float(m.group(3).replace(",", "."))
    else:
        m = re.search(r"(\d+[.,]\d{2})€/mois Engagement", t)
        if not m:
            return None
        p1, d1, p2 = float(m.group(1).replace(",", ".")), None, None
    return {"prix": p1, "dureePromo": d1, "prixApres": p2,
            "engagementMois": int(eng.group(1)) if eng else None}


def main():
    now = dt.datetime.now(dt.timezone.utc)
    urls = list_phone_urls()
    print(f"{len(urls)} fiches neuves candidates", file=sys.stderr)
    seen, phones = set(), {}
    for u in urls:
        slug = u.rsplit("/", 1)[1]
        if slug in seen:
            continue
        status, page = get(u)
        time.sleep(DELAY)
        if status != 200:
            seen.add(slug)
            continue
        vs = parse_phone_page(page)
        seen.add(slug)
        for v in vs:
            seen.add(v["seoId"])
            v["brand"] = brand_of(slug) or v["brand"]
            key = (v["brand"], v["model"], v["capacite"])
            cur = phones.get(key)
            # une entrée par modèle + capacité, on garde une couleur en stock
            if cur is None or (not cur["enStock"] and v["enStock"]):
                phones[key] = v
    plans = {}
    for k, path in PLANS.items():
        status, page = get(BASE + path)
        time.sleep(DELAY)
        p = parse_plan(page) if status == 200 else None
        if p:
            p["url"] = BASE + path
            plans[k] = p
    items = sorted(phones.values(), key=lambda p: (p["brand"] or "", p["model"], p["capaciteGo"] or 0))
    if len(items) < 10 or len(plans) < 2:
        print(f"Collecte incomplète ({len(items)} téléphones, {len(plans)} forfaits) : fichier non remplacé", file=sys.stderr)
        sys.exit(1)
    data = {
        "source": "boutique.orange.fr (pages publiques)",
        "misAJour": now.isoformat(timespec="minutes"),
        "forfaits": plans,
        "telephones": items,
    }
    os.makedirs(OUT_DIR, exist_ok=True)
    txt = json.dumps(data, ensure_ascii=False, indent=1)
    with open(os.path.join(OUT_DIR, "catalogue.json"), "w", encoding="utf-8") as f:
        f.write(txt)
    with open(os.path.join(OUT_DIR, "catalogue.js"), "w", encoding="utf-8") as f:
        f.write("window.CATALOGUE = " + txt + ";\n")
    print(f"{len(items)} téléphones, forfaits : {', '.join(plans)}", file=sys.stderr)


if __name__ == "__main__":
    main()
