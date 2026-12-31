# Blog

Le blog rassemble des articles datés, avec une accroche, des catégories et des étiquettes. Vous pouvez les rédiger dans toutes les langues du site. Ils figurent dans la liste du blog, en dehors de l’arborescence des pages. Dans la barre latérale, ouvrez **Contenu › Articles** pour rédiger vos articles et **Contenu › Paramètres** pour régler la présentation de la liste. Seule l’administration voit les paramètres.

Avec le profil Administration ou Rédaction, vous rédigez, publiez et supprimez des articles. Le module Blog est actif par défaut. Si l’administration le désactive sous **Modules**, les articles sont conservés. En v4, même dans un onglet déjà ouvert, vous devez attendre la réactivation du blog pour modifier ou supprimer des articles. Si votre site utilise encore la page d’accueil fournie, sa tuile Blog mène à la liste du blog dans la langue du visiteur. Sans liste publiée dans cette langue, ou si le module est désactivé, la tuile n’apparaît pas.

## Tâches

### Rédiger un article

Dans la version 4, ouvrez **Contenu › Articles**. La liste et la corbeille ne comptent que les articles. Les articles apparaissent par date de publication, du plus récent au plus ancien, puis viennent les brouillons sans date. Vous pouvez effectuer une recherche et filtrer par statut, langue, catégorie et étiquette.

Choisissez **Nouvel article** ici, dans le tableau de bord ou avec Ctrl K (⌘K sur Mac). Choisissez une **Liste**. S’il n’y en a qu’une, elle est déjà sélectionnée. S’il n’y en a aucune, choisissez **Créer une liste**, enregistrez-la et revenez à **Articles**. Choisissez **Créer et modifier**, saisissez le titre et le texte dans l’éditeur de blocs et enregistrez le brouillon.

Dans l’éditeur de la version 4, ouvrez la rubrique de référencement pour chaque langue. Saisissez un titre SEO de 200 caractères maximum et une méta-description de 160 caractères maximum. Si vous laissez ces champs vides, le titre et la description courte de l’article seront utilisés. Vous pouvez aussi demander aux moteurs de recherche de ne pas indexer l’article ou de ne pas suivre ses liens.

Markdown (v3)

1. Sous **Contenu › Articles**, choisissez **Nouveau**.
2. Dans la fenêtre **Choisir le type de contenu**, sélectionnez **Créer un article**.
3. Sous **Contenu de l’article**, ouvrez l’onglet de la langue voulue et renseignez **Titre**, **Identifiant URL** et **Résumé**. L’identifiant reprend automatiquement le titre jusqu’à ce que vous le modifiiez vous-même.
4. Rédigez l’article dans **Contenu (Markdown)**. Laissez vides les langues inutiles.
5. Sous **Moteurs de recherche**, vous choisissez ce que montrent les résultats de recherche. **Titre pour les moteurs de recherche** accepte 200 caractères ; vide, le titre de l’article est utilisé. Le nom du site est ajouté automatiquement. **Description pour les moteurs de recherche** accepte 160 caractères ; vide, le **Résumé** est utilisé. **Exclure cette page des résultats de recherche** masque l’article dans les moteurs de recherche.
6. Choisissez **Enregistrer**. Seules les personnes qui ont accès à l’espace d’administration peuvent voir ce brouillon.

### Illustrer le texte

1. Dans **Contenu (Markdown)**, placez le curseur à l’endroit voulu.
2. Choisissez **Insérer une image**, sélectionnez un fichier dans la médiathèque et réglez les **Options de l’image** (**Texte alternatif**, **Légende (facultatif)**, **Alignement** et **Lien de l’image (facultatif)**).
3. Choisissez **Insérer**.
4. Pour présenter plusieurs images à la suite, choisissez **Insérer une galerie**, sélectionnez les images puis choisissez **Insérer** sous **Options de la galerie**. Réorganisez-les avec **Déplacer avant** et **Déplacer après**. Pour reprendre la galerie plus tard, utilisez son bouton, par exemple **Modifier la galerie 1 (3 images)**, puis **Enregistrer la galerie**.
5. Vérifiez le résultat avec **Aperçu** et reprenez la rédaction avec **Retour à la modification**.

### Choisir l’image d’aperçu

1. Dans l’encadré **Image d’aperçu**, utilisez **Choisir une image** pour sélectionner un fichier.
2. Vérifiez la pastille **Publié** ou **Non publié**. Si l’image n’est pas encore publique, elle le deviendra avec l’article.
3. Pour la remplacer ou l’enlever, choisissez **Changer l’image** ou **Retirer l’image**.

L’image figure en tête d’article et sur sa carte dans les listes.

L’éditeur affiche la période de visibilité enregistrée. Si l’image d’aperçu est dans la corbeille ou ne se charge pas, restaurez-la ou remplacez-la.

Dans les deux éditeurs, passez à chaque langue et remplissez **Légende (facultatif)**. **Copier depuis la médiathèque** remplace le contenu du champ par le texte de la médiathèque dans cette langue, si disponible. Rien ne se copie automatiquement. Vérifiez le texte avant de publier. Il apparaît sous l’image dans l’article uniquement, jamais sur les cartes.

### Classer l’article

1. Dans le volet latéral, ouvrez **Catégories** et cochez jusqu’à 20 catégories pertinentes.
2. Sous **Étiquettes**, saisissez une étiquette dans **Ajouter une étiquette** et appuyez sur Entrée. Des suggestions apparaissent au fil de la saisie. Les nouvelles étiquettes seront créées à l’enregistrement.
3. Choisissez **Enregistrer**.

Les catégories dans la langue de l’article figurent à côté des étiquettes. Si une catégorie possède une page publique, son nom renvoie à cette page.

### Publier un article

Dans l’éditeur de blocs (v4), enregistrez l’article et choisissez **Publier** pour la langue souhaitée. Vous pouvez laisser le champ **Date et heure de publication** vide. La première publication fixe la date pour toutes les langues. Tant qu’aucune langue n’est publiée, la date automatique correspond à la première des publications encore programmées. Si vous annulez la dernière, la date s’efface. Si vous publiez maintenant, la date est celle de la publication. La date saisie à la main est conservée, sauf si elle coïncide à la minute et à la seconde près avec une publication programmée.

Markdown (v3)

La publication ou la programmation ajoute l’article à une liste de blog ou d’actualités. Les listes publiées viennent en premier, avec priorité au blog. Choisissez une liste sous **Où cela apparaît-il ?**. Vous pouvez en changer jusqu’à la première apparition de l’article sur le site. Ensuite, le déplacement se fait dans Structure. Chaque langue conserve son adresse après sa première publication. Le nom reprend le titre publié. L’article attend la publication de la liste. Avant de publier, demandez à l’administration de créer une liste de blog ou d’actualités dans Structure.

1. Enregistrez vos modifications pour que le bouton **Publier** ne soit plus grisé.
2. Vérifiez **Date et heure de publication**. Le champ indique par défaut la date et l’heure actuelles.
3. En haut de la page, choisissez **Publier**, puis **Confirmer**.
4. Si certaines images ne sont pas encore publiques, une fenêtre les énumère. Choisissez **Publier avec 1 image** (le nombre varie) pour les publier en même temps que l’article. Si une image porte la mention **Texte alternatif manquant**, rien n’est publié tant qu’elle n’en a pas : choisissez **Ajouter un texte alternatif**, décrivez l’image, enregistrez, puis publiez.

Vous publiez ainsi l’article entier et toutes ses traductions terminées. Dans la liste, le bouton **Publier** à côté de la pastille d’état a le même effet.

### Planifier la publication

1. Dans **Date et heure de publication**, indiquez un moment à venir et choisissez **Enregistrer**.
2. Choisissez **Planifier** et confirmez. L’article reste invisible sur le site jusqu’à l’heure prévue.
3. Pour revenir au brouillon, choisissez **Annuler la planification**.

### Si un article planifié n’apparaît pas

Un service du serveur publie les articles planifiés. Il vérifie chaque minute ce qui doit paraître : l’article est donc en général en ligne au plus tard une minute après l’heure prévue. Si ce service est à l’arrêt, l’article reste invisible.

Cinq minutes après l’heure prévue, la liste et l’éditeur affichent **Non publiée à l’heure prévue** à côté de l’état. Dans l’éditeur, un avertissement sous **État des langues** rappelle l’heure prévue. Votre texte est enregistré et la planification reste en place.

1. Si c’est urgent, ouvrez l’article, choisissez **Publier** à côté de la langue sous **État des langues** et confirmez. L’article est aussitôt en ligne.
2. Prévenez l’administration. Sur le tableau de bord, **État du système** indique si les **Tâches planifiées** fonctionnent. Si vous lisez **À l’arrêt**, ou si une tâche est citée sous **Jamais exécutées**, **En retard** ou **Échec à la dernière exécution**, le support technique doit vérifier le serveur.
3. Dès que le service fonctionne à nouveau, tous les articles dont l’heure est passée paraissent en quelques minutes. Si un article ne doit plus paraître, choisissez avant cela **Annuler la planification**.

### Publier langue par langue

Une traduction est prête avant les autres ? Après enregistrement, consultez **État des langues**. Chaque langue a sa ligne et ses propres commandes, dont **Commencer un brouillon**, **Publier**, **Planifier** et **Dépublier**. Dès que vous travaillez ainsi, l’éditeur remplace le bouton d’enregistrement unique par **Enregistrer et publier** et **Enregistrer comme brouillon**.

### Limiter la durée d’affichage

1. Sous **Période de visibilité**, choisissez **Définir la période**.
2. Renseignez **Visible à partir du**, **Visible jusqu’au** ou les deux. Laissez un champ vide pour ne fixer aucune limite de ce côté.
3. Enregistrez. En dehors de cette période, l’article disparaît du site dans toutes les langues. Avec **Supprimer la période**, vous revenez à **Sans limite de temps**.

### Retirer un article du site

1. Ouvrez l’article, choisissez **Dépublier** et confirmez. L’article quitte le site et redevient un brouillon.
2. Pour le retirer complètement, choisissez **Mettre à la corbeille**. La mise hors ligne est immédiate. Vous pourrez le restaurer depuis la corbeille.

### Retrouver des articles

Dans la version 4, recherchez une partie du slug dans les articles ou la corbeille, sans tenir compte des majuscules. Le chemin de la catégorie apparaît au-dessus du titre si l’archive est publique. La liste parente et son flux incluent les articles des sous-listes uniquement si celles-ci sont publiées et visibles.

Dans la version 4, utilisez **Rechercher du contenu**, **Statut** et **Langue**. Choisissez **Effacer les filtres** pour retrouver la liste complète et vider le champ de recherche. Un texte saisi sans avoir lancé la recherche y reste quand vous changez d’onglet, de filtre ou de page. Vous pouvez sélectionner plusieurs articles et choisir **Dépublier** ou **Mettre à la corbeille**. Combinez **Catégorie** et **Étiquette** pour afficher les articles qui répondent aux deux critères. Le nombre d’articles à côté de chaque catégorie ou étiquette ouvre la liste filtrée. Pour retirer un filtre, utilisez sa pastille. Sur téléphone, ouvrez d’abord **Filtres**.

Dans la version 4, sélectionnez les brouillons dans la liste des pages ou des articles et choisissez **Publier**. Vérifiez la langue proposée. Il s’agit de celle du filtre ou de la langue par défaut du site. Vous pouvez la modifier sans toucher aux autres langues. Vérifiez les images indiquées. Confirmez uniquement si elles peuvent être rendues publiques. Vérifiez le nombre de publications. Pour chaque brouillon écarté, le résultat indique son titre et le motif. Corrigez ces brouillons et sélectionnez à nouveau uniquement ceux-ci.

Markdown (v3)

Utilisez **Sans emplacement** pour trouver les anciens articles publiés. Sélectionnez-les et choisissez **Afficher dans le blog**.

Sous **Contenu › Articles**, utilisez **Rechercher du contenu** et les filtres **Type**, **Statut** et **Langue de traduction**. **Effacer les filtres** les retire tous et vide le champ de recherche ; la liste ne montre toujours que des articles. Votre saisie est conservée tant que vous vous contentez de filtrer ou de changer de page. Cochez plusieurs articles pour leur appliquer ensemble **Publier**, **Dépublier** ou **Mettre à la corbeille**. Sur téléphone, ouvrez d’abord **Filtres**.

### Organiser les catégories

1. Sous **Contenu › Articles**, ouvrez **Gérer** puis **Catégories du blog**.
2. Choisissez **Nouvelle catégorie**, puis une **Catégorie parente** ou **Premier niveau**. Indiquez un **Nom** dans au moins une langue et choisissez **Enregistrer**.
3. À côté de chaque catégorie, le menu des actions propose **Renommer / modifier**, **Monter**, **Descendre** et **Mettre à la corbeille**.

### Gérer les étiquettes

1. Sous **Contenu › Articles**, ouvrez **Gérer** puis **Étiquettes du blog**. Dans l’éditeur, **Gérer les étiquettes** mène à la même page.
2. Choisissez **Nouvelle étiquette** ou ouvrez le menu d’une étiquette pour accéder à **Renommer et traduire** et **Mettre à la corbeille**.
3. Pour réunir deux étiquettes, choisissez **Fusionner avec une autre étiquette**. Sous **Fusionner avec**, sélectionnez celle à conserver puis choisissez **Fusionner les étiquettes**. Les articles lui sont rattachés et l’ancienne adresse redirige vers la sienne.

L’onglet **Inutilisées (…)** recense les étiquettes sans article et indique leur nombre entre parenthèses.

## États et signification

| État | Signification |
|---|---|
| Brouillon | L’article est enregistré mais reste hors ligne. |
| Planifié | L’article attend l’heure prévue et paraît peu après. |
| Non publiée à l’heure prévue | S’affiche à côté de l’état quand l’heure est passée et que l’article n’est toujours pas en ligne. Voir « Si un article planifié n’apparaît pas ». |
| Publié | L’article est en ligne. Toute modification enregistrée apparaît aussitôt sur le site. |
| Expiré | La période de visibilité est terminée. L’article ne s’affiche plus. |
| Corbeille | L’article est hors ligne et en lecture seule. Restaurez-le pour le modifier. |

Sous **État des langues**, chaque version a son propre état (**Non commencée**, **Non prévue**, **Brouillon**, **Planifiée** ou **Publiée**). Si vous voyez **Modifications non publiées**, la version en ligne ne comprend pas encore vos dernières modifications enregistrées.

## Erreurs et solutions

- Publication prématurée ? Choisissez **Dépublier**. Vous pourrez republier le brouillon plus tard.
- Pour corriger une erreur dans un article publié, rectifiez le texte et enregistrez. Le site se met immédiatement à jour.
- Pour récupérer un article mis à la corbeille, réglez **Statut** sur **Corbeille** dans la liste et choisissez **Restaurer**. L’article revient comme brouillon. Publiez-le à nouveau.
- Restaurez une catégorie ou une étiquette depuis son onglet **Corbeille**. Elle conserve ses liens avec les articles.
- **Supprimer définitivement** est irréversible pour les articles, les catégories et les étiquettes. La fusion d’étiquettes l’est aussi.
- Quitter l’éditeur sans enregistrer : [Enregistrer ou quitter un formulaire](help.md#enregistrer-ou-quitter-un-formulaire).

## Paramètres associés

- Seule l’administration peut régler **Affichage des articles** sur **Grille** ou **Liste** sous **Contenu › Paramètres**. Les autres profils ne voient pas cette page.
- Pour publier les images, voir [Médias](media.md). Pour les pages et le menu, voir [Contenu](content.md).
- Les [commentaires](comments.md) sous les articles dépendent d’un module distinct.
- Les profils Administration et Rédaction permettent de rédiger, publier et supprimer des articles. Voir [Utilisateurs](accounts.md).

Retour au [sommaire du manuel](README.md).
