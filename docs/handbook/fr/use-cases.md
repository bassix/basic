# Tâches courantes

Chaque tâche de ce chapitre répond à une question du quotidien d’un site web. Elle commence par la situation dans laquelle vous en avez besoin. Elle se termine par ce que vous voyez quand tout a fonctionné.

Si vous débutez, commencez par le [Démarrage rapide](quick-start.md). Tout ce qu’une rubrique permet de faire en plus est décrit dans son chapitre. Chaque tâche y renvoie à la fin.

Si votre barre latérale n’affiche pas une entrée qu’une tâche mentionne, son module est désactivé ou votre profil ne la comprend pas. L’administration active un module sous **Modules** et modifie les profils sous **Utilisateurs**. Les titres signalent les tâches qui demandent l’administration.

## Tâches

### Publier une nouvelle page avec une image

Quand : votre site a besoin d’une page de plus, par exemple pour vos prestations.

Où : **Médias**, puis **Contenu › Pages**. Seule l’administration peut placer une page dans un menu. Sans place dans un menu, une page publiée n’a pas d’adresse : avec le profil **Rédaction**, demandez l’étape 6 à l’administration.

1. Sous **Médias**, choisissez **Importer des fichiers**. Sur l’image, choisissez **Afficher les détails**, remplissez **Titre** et **Texte alternatif**, puis choisissez **Enregistrer**.
2. Sous **Contenu › Pages**, choisissez **Nouveau**, puis **Créer une page**.
3. Sélectionnez l’onglet de votre langue. Remplissez **Titre** et **Description courte**.
4. Sélectionnez **Texte** comme **Type de bloc** et choisissez **Ajouter un bloc**. Écrivez votre texte dans le champ **Texte**.
5. Sélectionnez **Image** comme **Type de bloc** et choisissez **Ajouter un bloc**. Choisissez **Choisir dans la médiathèque**, reprenez votre image avec **Utiliser l’image** et choisissez **Enregistrer**.
6. Choisissez **+ Placer dans la structure…**. Sous **Zone de menu**, sélectionnez le menu, puis choisissez **Placer**.
7. Choisissez **Publier** en haut de la page et confirmez avec **Publier avec 1 image**.

Résultat : la page a le statut **Publié**. Elle figure dans le menu que vous avez choisi et affiche le texte et l’image.

Pour en savoir plus : les étapes 6 à 8 du [Démarrage rapide](quick-start.md) expliquent chaque geste. Tous les blocs et tous les champs sont décrits sous [Créer une page](content.md#créer-une-page).

### Modifier un texte sur une page publiée

Quand : une information de votre site n’est plus exacte, par exemple les horaires d’ouverture ou un prix.

Où : **Contenu › Pages**. Un article se trouve sous **Contenu › Articles**.

1. Sous **Rechercher du contenu**, saisissez un mot du titre et choisissez **Rechercher**. Choisissez le titre dans la liste.
2. Sélectionnez l’onglet de la langue dans laquelle le texte est écrit.
3. Modifiez le texte.
4. Choisissez **Enregistrer et publier**.

Résultat : le site affiche aussitôt le nouveau texte. Vérifiez avec **Voir le site web**.

Pour en savoir plus : chaque langue a son propre texte et se publie séparément. **État des langues** indique lesquelles sont publiques. Répétez la modification dans les autres langues de votre site. Le chapitre [Contenu](content.md) décrit les pages et les blocs.

### Modifier le menu (administration)

Quand : une entrée doit remonter dans le menu, porter un autre nom ou en disparaître.

Où : **Contenu › Structure**. Seule l’administration peut ouvrir cette page.

1. Sous **Racine**, sélectionnez le menu, par exemple la navigation principale.
2. Ordre : sur l’entrée, ouvrez le menu à trois points et choisissez **Monter** ou **Descendre**. L’ordre est enregistré aussitôt.
3. Nom : dans ce même menu, choisissez **Modifier**. À droite, sélectionnez l’onglet de votre langue, ouvrez **Nom et URL**, modifiez le **Libellé** et choisissez **Enregistrer**.
4. Masquer : choisissez **Modifier**. Ouvrez **Position dans la structure**, décochez **Visible** et choisissez **Enregistrer**.
5. Sous **Aperçu**, regardez le menu enregistré.

Résultat : le menu de votre site affiche le nouvel ordre et le nouveau nom. Une entrée n’y apparaît que tant que sa page est publiée. Dans la structure, une entrée masquée porte la mention **Masquée**. Sa page reste accessible à son adresse.

Pour en savoir plus : [Organiser le menu dans la structure (administration)](content.md#organiser-le-menu-dans-la-structure-administration).

### Rédiger un article et le publier à une date choisie

Quand : vous avez une nouvelle qui doit paraître un jour précis.

Où : **Contenu › Articles**.

Au préalable : une liste de blog ou d’actualités publiée. Un article ne paraît sur le site que dans une telle liste. Si la section **Où cela apparaît-il ?** signale qu’il n’y en a pas, demandez à l’administration d’en créer une sous **Contenu › Structure**.

1. Choisissez **Nouveau**, puis **Créer un article**.
2. Sélectionnez l’onglet de votre langue. Remplissez **Titre**, **Résumé** et **Contenu (Markdown)**.
3. Choisissez **Enregistrer**. Si **Où cela apparaît-il ?** propose ensuite **Liste de blog ou d’actualités**, choisissez la liste de votre article.
4. Sous **Date et heure de publication**, saisissez le jour et l’heure. Choisissez à nouveau **Enregistrer**.
5. Choisissez **Planifier** en haut de la page et confirmez avec **Planifier**.

Résultat : l’article a le statut **Planifié**. **Où cela apparaît-il ?** indique la liste dans laquelle il paraîtra. Au moment prévu, il figure dans cette liste sur votre site et le statut passe à **Publié**. Si la section indique que l’article attend, la liste n’est pas encore publiée : demandez à l’administration de la publier.

Pour en savoir plus : si vous laissez la date et l’heure telles quelles, le bouton s’appelle **Publier** et l’article paraît aussitôt. Le reste est décrit sous [Planifier la publication](blog.md#planifier-la-publication).

### Proposer un PDF en téléchargement

Quand : les visiteurs doivent pouvoir télécharger un fichier, par exemple vos tarifs.

Où : **Médias**, puis une page publiée sous **Contenu › Pages**.

1. Sous **Médias**, choisissez **Importer des fichiers** et sélectionnez votre PDF.
2. Sur le document, choisissez **Afficher les détails**. Sous **Titre**, saisissez un nom que les visiteurs peuvent voir. Choisissez **Enregistrer**.
3. Choisissez **Publier le document**.
4. Ouvrez la page et sélectionnez l’onglet de votre langue.
5. Sélectionnez **Appel à l'action** comme **Type de bloc** et choisissez **Ajouter un bloc**. Remplissez **Titre** et **Libellé du bouton**.
6. Choisissez **Choisir un document** et reprenez votre PDF avec **Utiliser le document**.
7. Choisissez **Enregistrer et publier**.

Résultat : le document porte la mention **Publié**. La page affiche un bouton avec votre libellé. Ce bouton ouvre le PDF.

Pour en savoir plus : un lien peut aussi figurer au milieu d’un texte. Dans les détails du document, choisissez **Copier le lien pour les textes** et collez le lien dans le champ **Texte**. Voir [Lier un document dans un texte](media.md#lier-un-document-dans-un-texte).

### Retirer rapidement un contenu du site

Quand : votre site affiche quelque chose qui ne doit pas y figurer, par exemple un prix erroné ou une image que vous n’avez pas le droit d’utiliser.

Où : **Contenu › Pages** ou **Contenu › Articles** pour un texte. **Médias** pour une image ou un document.

1. Page ou article : sur la ligne de l’entrée, choisissez **Dépublier** et confirmez avec **Dépublier**.
2. Image : sur l’image, choisissez **Afficher les détails**, puis **Retirer l’aperçu** et **Confirmer le retrait**. Pour un document, le bouton s’appelle **Retirer la publication**.
3. Vérifiez avec **Voir le site web** que le contenu a disparu.

Résultat : la page ou l’article a le statut **Brouillon**. Son adresse ne mène plus à rien sur le site et l’entrée ne figure plus dans le menu. Une image retirée porte la mention **Non publié** et manque sur toutes les pages qui l’utilisent.

Pour en savoir plus : le texte et le fichier restent dans l’espace d’administration. **Publier** remet la page ou l’article en ligne, **Publier l’aperçu** fait de même pour l’image. Ce que des visiteurs ont déjà téléchargé ne se récupère pas. Voir [Retirer un article du site](blog.md#retirer-un-article-du-site).

### Répondre à une demande de contact

Quand : un message est arrivé par le formulaire de contact de votre site. Les destinataires des demandes de contact en sont avertis par e-mail. Dans la barre latérale, un nombre s’affiche à côté de **Demandes de contact**.

Où : **Contact › Demandes de contact**. Outre l’administration, le profil **Service contact** permet de répondre.

Au préalable : le compte expéditeur affiche **Connexion vérifiée** ([étape 4 du Démarrage rapide](quick-start.md#étape-4-configurer-lenvoi-des-e-mails)). Votre réponse part par ce compte.

1. Dans la liste, choisissez l’objet de la demande.
2. Lisez le message. Si vous travaillez à plusieurs, choisissez **M’attribuer**.
3. Écrivez dans le champ **Réponse**. **Aperçu** montre l’e-mail tel qu’il arrivera.
4. Choisissez **Envoyer et marquer comme traitée**.

Résultat : la demande se trouve dans l’onglet **Traitées**. Votre réponse part à l’adresse de l’expéditeur et figure sous **E-mail › Boîte d’envoi**.

Pour en savoir plus : [Lire une demande et y répondre](contact.md#lire-une-demande-et-y-répondre).

### Envoyer une newsletter (administration)

Quand : vous voulez écrire à toutes les personnes qui se sont abonnées à votre newsletter. Les visiteurs s’abonnent avec le formulaire de la page de contact de votre site et confirment leur adresse par e-mail. Ils figurent ensuite sous **Newsletter › Abonnés** avec le statut **Confirmé**.

Où : **Newsletter › Campagnes**. Seule l’administration peut l’envoyer. Avec le profil **Rédaction**, vous rédigez et testez la campagne, étapes 1 à 4.

Au préalable : au moins un abonné a le statut **Confirmé**. Le compte expéditeur affiche **Connexion vérifiée** ([étape 4 du Démarrage rapide](quick-start.md#étape-4-configurer-lenvoi-des-e-mails)), et **Destinataires internes** contient une adresse pour le test ([étape 3](quick-start.md#étape-3-renseigner-le-nom-du-site-et-son-propriétaire)).

1. Choisissez **Nouvelle campagne**. Sous **Nom de la campagne**, saisissez un nom. Seuls vous et votre équipe le voyez.
2. Remplissez **Objet** et **Message**. Chaque langue a son onglet. Un texte est toujours nécessaire dans la langue par défaut du site.
3. Choisissez **Enregistrer**.
4. Choisissez **Envoyer un test**, cochez l’une des adresses proposées, puis choisissez **Envoyer le test**. Lisez le message de test dans votre boîte aux lettres.
5. Choisissez **Envoyer ou planifier**. Sous **Quand**, sélectionnez **Maintenant**. Pour un envoi différé, sélectionnez **Plus tard** et indiquez le moment voulu sous **Date d’envoi**.
6. Vérifiez **Destinataires** et **Durée**. Confirmez avec **Envoyer à … abonnés**.

Résultat : **Statut** affiche **Planifiée** et le moment de l’envoi. Avec **Maintenant**, l’envoi commence en moins d’une minute. La campagne y compte ensuite **Destinataires**, **En attente**, **Envoyés** et **Échecs**. Quand tout est parti, le statut indique **Envoyée**.

Pour en savoir plus : [Envoyer ou planifier une campagne (administration)](newsletter.md#envoyer-ou-planifier-une-campagne-administration).

### Modifier l’adresse ou le numéro de téléphone (administration)

Quand : vous avez déménagé ou changé de numéro de téléphone.

Où : **Paramètres › Site web**. Seule l’administration peut ouvrir cette page.

1. Allez à la section **Propriétaire du site**.
2. Modifiez les champs sous **Adresse** ou **Contacts publics**.
3. Regardez l’**Aperçu**. Il montre déjà le pied de page et les mentions légales avec les nouvelles coordonnées.
4. Choisissez **Enregistrer** à la fin du formulaire.

Résultat : le pied de page, les mentions légales et la page de contact de votre site affichent aussitôt les nouvelles coordonnées. Les textes juridiques qui utilisent des variables les reprennent aussi.

Pour en savoir plus : ce que vous avez écrit vous-même dans le texte d’une page ne change pas. Voir [Renseigner les coordonnées du propriétaire](website.md#renseigner-les-coordonnées-du-propriétaire).

### Enregistrer un client (administration)

Quand : vous voulez réunir au même endroit les noms, les coordonnées et les adresses de vos clients. Le client n’a pas besoin de compte pour cela et ne reçoit aucun e-mail.

Où : **Clients**. Seule l’administration travaille avec les clients. La première fois, elle active le module **Clients** sous **Modules** et confirme avec **Activer**.

1. Choisissez **Ajouter un client**.
2. Sélectionnez le **Type** : **Client particulier** ou **Entreprise**. Pour un particulier, un nom de famille ou une adresse e-mail suffit. Pour une entreprise, remplissez **Raison sociale**.
3. Choisissez **Ajouter le client**. La page du client s’ouvre.
4. Pour une entreprise, choisissez **Ajouter un interlocuteur**, saisissez le nom et confirmez avec **Ajouter un interlocuteur**.
5. Choisissez **Ajouter une coordonnée**. Sélectionnez le **Moyen de contact**, saisissez la coordonnée et choisissez **Enregistrer**.
6. Choisissez **Ajouter une adresse**, remplissez les champs et choisissez **Enregistrer l’adresse**.

Résultat : le client a un **Numéro de client** et figure avec ce numéro dans la liste sous **Clients**.

Pour en savoir plus : [Ajouter et suivre des clients sans compte](customers.md#ajouter-et-suivre-des-clients-sans-compte).

### Retirer l’accès d’une personne (administration)

Quand : quelqu’un ne travaille plus pour vous et ne doit plus pouvoir se connecter.

Où : **Utilisateurs**. Seule l’administration peut ouvrir cette page.

Au préalable : si cette personne est la seule à avoir le profil **Administration**, donnez-le d’abord à un autre compte actif. Personne ne peut désactiver son propre compte : une autre personne de l’administration s’en charge.

1. Repérez le compte de la personne dans la liste.
2. Sur le compte, choisissez **Désactiver** et confirmez avec **Désactiver**.
3. Si vous n’avez plus besoin du compte, choisissez ensuite **Mettre à la corbeille**.

Résultat : le compte a le statut **Désactivé**. La personne est déconnectée de tous ses appareils et ne peut plus se connecter. Les liens encore valables d’une invitation ou d’une réinitialisation du mot de passe ne fonctionnent plus.

Pour en savoir plus : **Réactiver** rend l’accès. Si la personne connaissait le mot de passe de votre compte de messagerie, changez-le chez votre fournisseur et saisissez le nouveau sous **E-mail › Paramètres**. Voir [Suspendre ou rétablir l’accès](accounts.md#suspendre-ou-rétablir-laccès).

## États et signification

Vous rencontrez ces états au fil des tâches.

| État | Où | Signification |
| --- | --- | --- |
| **Brouillon** | **Pages**, **Articles** | Le contenu n’est visible que dans l’espace d’administration. |
| **Planifié** | **Articles** | L’article paraît au moment prévu. |
| **Publié** | **Pages**, **Articles** | Les visiteurs voient le contenu. |
| **Masquée** | **Structure** | L’entrée ne figure pas dans le menu. La page reste accessible à son adresse. |
| **Non publié** | **Médias** | Le site n’affiche pas le fichier. |
| **Publié** | **Médias** | Les visiteurs voient l’image ou téléchargent le document. |
| **Traitée** | **Demandes de contact** | La demande a reçu une réponse ou a été close. |
| **Confirmé** | **Abonnés** | La personne a confirmé son adresse et reçoit la newsletter. |
| **Désactivé** | **Utilisateurs** | Le compte existe toujours. La personne ne peut pas se connecter. |

## Erreurs et solutions

- Publié trop tôt ? **Dépublier** retire la page ou l’article du site. Le texte est conservé comme brouillon.
- Mauvaise date ? Avec **Annuler la planification**, l’article planifié redevient un brouillon.
- Entrée de menu masquée par erreur ? Sous **Position dans la structure**, cochez à nouveau **Visible** et enregistrez.
- Mauvaise image publiée ? **Retirer l’aperçu** l’enlève du site.
- Mauvais compte désactivé ? **Réactiver** rend l’accès.
- Impossible à annuler : une newsletter ou une réponse envoyée est déjà partie. **Supprimer définitivement** efface les données pour de bon.

## Paramètres associés

Ces tâches reviennent moins souvent. Elles sont décrites dans le chapitre de leur rubrique.

- Modifier les mentions légales ou la politique de confidentialité : [Modifier et publier un texte juridique](website.md#modifier-et-publier-un-texte-juridique).
- Vérifier qu’un e-mail est parti : [Vérifier un envoi](email.md#vérifier-un-envoi).
- Changer de mot de passe ou de langue : [Modifier votre profil](accounts.md#modifier-votre-profil).
- Inviter un ou une collègue : étape 10 du [Démarrage rapide](quick-start.md). Seule l’administration peut le faire.
- Une personne demande ses données ou exige leur suppression : [Données personnelles : accès et effacement](personal-data.md). Seule l’administration peut le faire.
- Activer ou désactiver un module : [Modules](README.md#modules). Seule l’administration peut le faire.
