# Statistiques

Combien de visiteurs et de pages vues le site a-t-il enregistrés ? Quelles pages attirent le plus de lecteurs ? Quels sites vous envoient des visiteurs et quelles adresses aboutissent à une page introuvable ? Les statistiques répondent à ces questions sans cookies et sans identifier les visiteurs.

Dans la barre latérale, **Statistiques** regroupe **Aperçu** et **Paramètres**. Les profils Administration et Rédaction permettent de consulter les chiffres. Seule l’administration voit les paramètres.

## Tâches

### Consulter les chiffres

1. Ouvrez **Statistiques › Aperçu**. La carte **Utilisation du site** du tableau de bord affiche déjà l’essentiel ; **Ouvrir les statistiques** vous amène ici.
2. En haut de la page, choisissez **7 jours**, **30 jours** ou **90 jours**. Ce choix vaut pour toute la page.
3. Pour lire les valeurs d’une journée, pointez le graphique, touchez-le ou servez-vous des flèches du clavier. **Tableau** donne les mêmes journées en chiffres.

Sous chaque chiffre, vous voyez l’écart avec le même nombre de jours juste avant. Seules les journées complètes sont comparées. La journée en cours n’est pas terminée : le graphique la trace en pointillé. Les pages vues forment la ligne continue à points pleins, les visiteurs la ligne en tirets à anneaux. La droite en tirets indique combien de pages étaient vues par jour, en moyenne, pendant la période précédente.

Viennent ensuite trois listes : **Pages les plus lues**, **Origine des visiteurs** et **Pages introuvables**. Chacune montre les cinq premières lignes. S’il y en a davantage, le bouton à côté du titre en ouvre jusqu’à dix. Il apparaît aussi lorsqu’une adresse est trop longue pour sa ligne et permet de la lire en entier.

Lorsqu’une adresse contient une adresse e-mail, un numéro de téléphone ou un lien personnel, `:token` s’affiche à cet endroit. Les adresses qui ne diffèrent que par cette partie sont additionnées sur une seule ligne.

### Repérer les liens brisés

1. Ouvrez **Statistiques › Aperçu**.
2. Sous **Pages introuvables**, relevez sur chaque ligne l’**Adresse** demandée et son nombre de **Vues**.
3. Corrigez le lien qui mène à cette adresse ou créez la page manquante (voir [Contenu](content.md)).

### Régler la durée de conservation (administration)

1. Ouvrez **Statistiques › Paramètres**.
2. Indiquez la durée dans **Conserver les chiffres quotidiens pendant (jours)**.
3. Choisissez **Enregistrer**.

Un nettoyage périodique efface les journées plus anciennes. Pour chaque journée terminée, chaque tableau conserve les 100 entrées aux chiffres les plus élevés. Le reste est additionné sous « autres ».

### Tenir compte du choix des visiteurs (administration)

1. Ouvrez **Statistiques › Paramètres**.
2. Par défaut, **Respecter le signal de confidentialité du navigateur** est activé. Les visiteurs dont le navigateur envoie le signal Do Not Track ou Global Privacy Control sont exclus du décompte.
3. Si vous désactivez cette option, confirmez avec **Les compter**. Ces visiteurs compteront alors comme les autres.

## États et signification

- « Le module Statistiques est désactivé. » Le site ne compte aucune visite. L’administration peut activer le module sous **Modules**.
- Le bouton d’une période plus longue est pâle tant qu’elle ne montrerait rien de plus que la période plus courte. Les 30 jours s’ouvrent au huitième jour compté, les 90 jours au trente et unième. La date figure sous le graphique.
- « Statistiques désactivées jusqu’au …, comparaison à partir du … » Rien n’a été compté pendant l’interruption ; une comparaison plus tôt serait fausse. Elle reviendra à la date indiquée.
- « Comparaison avec la période précédente à partir du … » Le site n’est pas compté depuis assez longtemps. La comparaison apparaîtra à la date indiquée.
- « Aucune visite comptée pour le moment » Le décompte est actif, mais personne n’a encore visité le site. Les premiers chiffres suivront la première visite.
- « Rien de compté depuis le … » Un site habituellement visité n’a enregistré aucune vue pendant au moins trois journées complètes. Choisissez **Voir le site web** pour vérifier qu’il répond.
- **Non chargé** Les chiffres ne sont pas arrivés. Choisissez **Réessayer**. Les chiffres enregistrés sont conservés. Si le problème persiste, communiquez au support technique le statut affiché.

## Erreurs et solutions

- Le nombre de visiteurs vous paraît élevé ? Le total additionne les chiffres quotidiens. Une personne qui revient un autre jour compte à nouveau. Le chiffre est juste : il compte des journées, pas des personnes.
- Si vous avez désactivé le module, réactivez-le sous **Modules**. Vous retrouverez tous les chiffres enregistrés. Seule l’administration active les modules.
- Vérifiez la durée de conservation avant d’enregistrer. Si vous la réduisez trop, le prochain nettoyage effacera définitivement les journées au-delà de la nouvelle limite.

## Paramètres associés

Seule l’administration voit les paramètres. Votre politique de confidentialité doit mentionner le décompte des visites. Sous **Statistiques › Paramètres**, vous trouverez un modèle qui en explique le fonctionnement. Reprenez les passages utiles dans votre texte sous **Paramètres › Mentions légales et confidentialité** (voir [Paramètres](website.md)).

L’administration peut activer ou désactiver les statistiques sous **Modules**. Pour la carte de fréquentation, voir [Tableau de bord](dashboard.md).

Retour au [sommaire du manuel](README.md).
