<p align="center"><img src="https://raw.githubusercontent.com/Marlboro62/eau-card/main/images/icon-256.png" alt="Carte Eau" width="160"></p>

<p>
  ☕ <strong>Si cette carte vous est utile, vous pouvez soutenir le projet :</strong>
</p>

<div style="white-space: nowrap; line-height: 0;">
  <a
    href="https://www.buymeacoffee.com/Marlboro62"
    target="_blank"
    rel="noopener noreferrer"
    style="display: inline-block; text-decoration: none; vertical-align: middle;"
  ><img
    src="https://img.buymeacoffee.com/button-api/?text=Offrir%20un%20caf%C3%A9&emoji=%E2%98%95&slug=Marlboro62&button_colour=FF5F5F&font_colour=ffffff&font_family=Cookie&outline_colour=000000&coffee_colour=FFDD00"
    alt="Offrir un café sur Buy Me a Coffee"
    height="45"
    style="display: block; border: 0;"
  ></a>&nbsp;&nbsp;<a
    href="https://ko-fi.com/M4M2QL45X"
    target="_blank"
    rel="noopener noreferrer"
    style="display: inline-block; text-decoration: none; vertical-align: middle;"
  ><img
    src="https://storage.ko-fi.com/cdn/kofi6.png?v=6"
    alt="Soutenir le projet sur Ko-fi"
    height="45"
    style="display: block; border: 0;"
  ></a>
</div>

# Carte Eau

Carte Lovelace pour la consommation d'**eau lue en direct** par un capteur branché sur le compteur d'eau : **Aquaro**, compteur d'impulsions **ESPHome**, ou tout autre compteur d'eau cumulé dans Home Assistant.

Même présentation que la [Carte Gazpar](https://github.com/Marlboro62/gazpar-card), la [Carte ZLinky](https://github.com/Marlboro62/ZLinky-Card) et la [Carte Enedis Linky New](https://github.com/Marlboro62/content-card-linky-new) : tout vient des statistiques de Home Assistant.

**🎮 [Essayer la démo en ligne](https://marlboro62.github.io/eau-card/docs/demo.html)** : la vraie carte avec des données inventées, sans Home Assistant ni compteur (compteur en litres, en m³ ou en impulsions, fuite, gel, thème clair ou sombre).

## Ce que la carte affiche

- **Aujourd'hui, en direct** : consommation depuis minuit en litres (et en m³), coût, écart avec hier à la même heure.
- **Eau en cours** : une pastille s'allume quand l'eau coule, avec le débit en L/min (d'après le capteur de débit, ou à défaut les changements du compteur).
- **Alertes** : fuite signalée par votre détecteur, **débit continu la nuit** (l'eau a coulé chaque heure entre 1 h et 5 h : chasse d'eau qui fuit, robinet mal fermé), **risque de gel** d'après la température ambiante.
- **Heure par heure** du jour affiché, en litres (les heures de la plage de nuit en violet).
- **Jours précédents** : les flèches ‹ › (ou un clic sur une barre du graphique) affichent un autre jour ; « Aujourd'hui » revient au jour en cours.
- **Détail du jour** : eau potable, assainissement, abonnement, total.
- **Compteur** : index en m³, débit, état de la fuite, bilan de la nuit, température, prix du m³ et du litre.
- **Semaine, mois et année** en m³ jusqu'à hier, avec la projection du mois en cours et la comparaison avec l'an dernier (seulement si les statistiques couvrent presque toute la période).
- **Graphique** des 7, 14 ou 31 derniers jours.
- **Sections rabattables** : Compteur, Semaine, mois et année, et Historique se replient d'un clic, avec un résumé sur la ligne du titre.

## Installation

### Avec HACS

[![Ouvrir dans HACS](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=Marlboro62&repository=eau-card&category=plugin)

1. Ouvrez **HACS**, menu ⋮ › **Dépôts personnalisés** : adresse `https://github.com/Marlboro62/eau-card`, catégorie **Tableau de bord** (Lovelace). Ou cliquez sur le bouton ci-dessus.
2. Cherchez **Carte Eau**, installez-la, puis rechargez la page (**Ctrl+F5**).
3. Ajoutez la carte **Carte Eau** à un tableau de bord : l'éditeur propose le compteur d'eau, le débit et le détecteur de fuite qu'il trouve.

### Manuellement

1. Copiez `eau-card.js` dans `/config/www/`.
2. **Paramètres › Tableaux de bord › Ressources** : ajoutez `/local/eau-card.js`, type **Module JavaScript**.
3. Rechargez la page (**Ctrl+F5**).

## Configuration

Le plus simple est l'**éditeur visuel**. En YAML :

```yaml
type: custom:eau-card
entity: sensor.consommation_eau_maison                   # compteur cumulé en L ou en m³
flow_entity: sensor.consommation_eau_maison_instantanee  # débit en L/min (facultatif)
leak_entity: sensor.active_leaks                         # détecteur de fuite (facultatif)
temperature_entity: sensor.ambient_temperature           # température ambiante (facultatif)
price: 2.21                                              # eau potable, en €/m³ TTC
sanitation_price: 1.94                                   # assainissement, en €/m³ TTC (facultatif)
subscription_price: 5.80                                 # abonnement mensuel TTC (facultatif)
```

| Option | Rôle | Par défaut |
| --- | --- | --- |
| `entity` | Compteur d'eau **cumulé** : litres ou m³ (ou impulsions sans unité). Il doit avoir la classe d'état `total_increasing`. **Pas le débit** en L/min | — |
| `meter` | Nature du compteur : `auto` (d'après son unité), `l` (litres), `m3` ou `pulses` (impulsions). À forcer si l'unité affichée est fausse | `auto` |
| `pulse_volume` | Volume d'une impulsion **en litres**, pour un compteur en impulsions (inscrit sur le compteur : souvent 1 L ou 10 L) | `1` |
| `index_offset` | Index de départ en m³, ajouté à l'**index affiché** pour qu'il corresponde à celui du compteur (un module compte souvent depuis 0 à son installation). Sans effet sur les consommations | — |
| `flow_entity` | Débit instantané (L/min, L/h, m³/h…) : allume la pastille « Eau en cours » et affiche le débit | — |
| `live_minutes` | Sans débit : « Eau en cours » si le compteur a bougé depuis moins de … minutes | `5` |
| `leak_entity` | Détecteur de fuite : capteur binaire (`on` = fuite), nombre de fuites (plus de 0 = fuite) ou état texte | — |
| `night_check` | Alerte si l'eau a coulé **chaque heure** de la plage de nuit (fuite probable) | `true` |
| `night_start`, `night_end` | Plage de nuit surveillée, en heures entières | `1`, `5` |
| `night_min` | Débit continu à partir de … litres par heure | `1` |
| `temperature_entity` | Température ambiante près du compteur (alerte de gel) | — |
| `frost_temperature` | Alerte de gel à partir de … °C | `3` |
| `price` | Prix du m³ d'**eau potable** TTC, en €/m³ : passe avant les deux suivants | — |
| `price_entity` | …ou entité du prix (`input_number` en €/m³, ou en €/L si son unité le dit) | — |
| `energy_prices` | Sinon, prendre le prix de l'eau réglé dans le **tableau Énergie** | `true` |
| `sanitation_price` | Prix du m³ d'**assainissement** (collecte et traitement des eaux usées) TTC, ajouté au coût et détaillé à part | — |
| `sanitation_price_entity` | …ou entité qui le donne | — |
| `subscription_price` | Abonnement **mensuel** TTC (eau et assainissement), ajouté au coût au prorata des jours. Facturé à l'année : divisez par 12 | — |
| `days` | Jours affichés dans le graphique : 7, 14 ou 31 | `14` |
| `show_cost`, `show_details`, `show_scale` | Coûts, détail du jour, échelle des graphiques | `true` |
| `show_live`, `show_totals`, `show_chart` | Afficher les sections « Compteur », « Semaine, mois et année », « Historique » | `true` |
| `live_open`, `totals_open`, `chart_open` | Sections ouvertes au départ (un clic sur leur titre les rabat, choix retenu par le navigateur) | `true` |
| `show_week`, `tiles_horizontal` | Cases de la semaine en cours et de la semaine dernière ; disposition en 3 colonnes | `false` |
| `water_color` | Couleur des barres (roue de couleurs dans l'éditeur) | bleu |
| `theme` | `v2` (bleu nuit), `auto` (clair si Home Assistant est en clair), `ha` (thème de Home Assistant) | `v2` |
| `font_size` | Taille du texte en % | `100` |

## Exemple : Aquaro

Un Aquaro remonte en général quatre entités (les noms exacts dépendent de votre installation : vérifiez-les dans **Outils de développement › États**) :

| Entité | Option de la carte |
| --- | --- |
| Consommation cumulée, en **L** (par exemple « Consommation eau maison ») | `entity` |
| Consommation instantanée, en **L/min** | `flow_entity` |
| Fuites actives (« Active Leaks ») | `leak_entity` |
| Température ambiante (« Ambient Temperature ») | `temperature_entity` |

Attention à ne pas choisir la consommation **instantanée** comme compteur : c'est un débit, la carte le signale.

## Le prix de l'eau

Sur la facture d'eau, le prix du m³ se décompose en général en trois parts : **eau potable** (distribution), **collecte et traitement des eaux usées** (assainissement), et **redevances** de l'agence de l'eau. Le plus simple :

- `price` : le prix du m³ de la part eau potable, redevances comprises, TTC ;
- `sanitation_price` : celui de la part assainissement, TTC (à laisser vide si vous n'êtes pas raccordé au tout-à-l'égout) ;
- `subscription_price` : les parts fixes (abonnement), ramenées au mois.

Si vous ne voulez qu'un prix, mettez le prix total du m³ dans `price`. La carte signale un prix qui semble saisi au litre au lieu du m³, ou un abonnement qui semble annuel.

## Bon à savoir

- Le compteur doit avoir des **statistiques à long terme** (classe d'état `total_increasing`) : la carte lit les totaux par jour et par heure enregistrés par Home Assistant. Sans elles, elle le signale.
- L'historique commence à la mise en service du capteur dans Home Assistant.
- La **surveillance de nuit** se fonde sur les statistiques par heure : une chasse d'eau qui fuit consomme quelques litres chaque heure, alors qu'une consommation normale laisse des heures à zéro. Un adoucisseur qui se régénère la nuit ou un arrosage automatique peuvent la déclencher : décalez la plage ou relevez `night_min`.
- Le coût est une **estimation** : prix du m³ × volume, plus l'abonnement si vous l'indiquez.

## Licence

MIT, © 2026 Marlboro62.
