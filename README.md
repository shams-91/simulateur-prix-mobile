# Simulateur prix mobile

Page d'aide à la vente : choisir un téléphone, une capacité, nouveau client ou déjà client,
forfait 200 Go ou 300 Go, et montrer au client trois prix :

1. téléphone seul (comptant) ;
2. téléphone avec forfait + coût total sur 24 mois ;
3. forfait + téléphone financé en 24 fois (TAEG, coût du crédit, montant total dû).

## D'où viennent les prix

- **Automatique** (`scripts/scrape.py`, tous les jours vers 9h30, heure de Paris, via GitHub Actions) :
  pages **publiques** de boutique.orange.fr uniquement : liste des téléphones neufs
  (Apple, Samsung, Xiaomi, Motorola, Honor), prix avec forfait éligible pour un nouveau client,
  conditions de financement affichées, prix des forfaits 200 Go et 300 Go.
- **Saisi en boutique** (« Mode conseiller ») : prix comptant, prix par forfait, prix déjà client.
  Ces prix sont enregistrés dans le navigateur du poste (localStorage) et ne quittent pas le PC.
  Boutons « Exporter / Importer » pour les sauvegarder ou les copier sur un autre poste.

Aucune connexion à un compte, aucun outil interne, aucune API non publique n'est utilisé.
Si un prix n'est pas connu, la page affiche « Prix à vérifier » : elle n'invente rien.

## Utilisation

Ouvrir `index.html` dans un navigateur (ou l'adresse GitHub Pages si elle est activée).

## Mise à jour manuelle

```
python3 scripts/scrape.py
```
