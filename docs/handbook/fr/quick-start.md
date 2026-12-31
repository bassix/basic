# Démarrage rapide

Ce guide vous conduit de la première connexion à votre première page publiée. Il s’adresse à la personne qui met le site en place. Pour le suivre, il vous faut un compte avec le profil **Administration**.

Suivez les dix étapes dans l’ordre. Chacune indique son objectif, l’endroit où aller dans l’espace d’administration, le résultat et le chapitre qui donne les détails.

Trois rôles interviennent dans les étapes : le propriétaire du site, l’administration et le support technique. [Qui fait quoi](README.md#qui-fait-quoi) les présente. Les étapes 3, 4, 8 et 10 ont besoin de l’administration, et chacune le précise.

Préparez les éléments suivants :

- L’adresse de l’espace d’administration : celle de votre site, suivie de `/admin/`.
- Votre accès : une invitation reçue par e-mail, ou une adresse e-mail et un mot de passe fournis par le support technique.
- Les coordonnées du propriétaire du site pour le pied de page et les mentions légales : nom, forme juridique, adresse, numéro de téléphone et adresse e-mail.
- Les données d’accès de la boîte aux lettres depuis laquelle votre site envoie ses e-mails : serveur, port, nom d’utilisateur et mot de passe. Votre fournisseur de messagerie vous les communique.
- Une image au format JPEG, PNG ou WebP et le texte de votre première page.

## Tâches

### Étape 1 : se connecter

Objectif : votre session est ouverte, l’espace d’administration s’affiche dans votre langue et personne d’autre que vous ne connaît votre mot de passe.

Où : la page de connexion de l’espace d’administration.

1. Si vous avez reçu une invitation par e-mail, ouvrez le lien qu’elle contient. Sur la page **Accepter l’invitation**, saisissez un mot de passe sous **Nouveau mot de passe** et choisissez **Définir le mot de passe**. La page **Se connecter** s’ouvre.
2. Sans invitation, ouvrez l’adresse de l’espace d’administration pour arriver sur la page **Se connecter**.
3. Remplissez **Adresse e-mail** et **Mot de passe**, puis choisissez **Se connecter**.
4. Si l’espace d’administration s’affiche dans une autre langue, sélectionnez votre avatar en haut à droite, puis **Langue** et votre langue.
5. Si quelqu’un d’autre vous a communiqué le mot de passe, changez-le maintenant. Sélectionnez votre avatar, puis **Mon profil**. Choisissez **Modifier le mot de passe**, remplissez **Mot de passe actuel** et **Nouveau mot de passe**, puis choisissez à nouveau **Modifier le mot de passe**. Vous restez ensuite sur la page **Mon profil**. Choisissez **Tableau de bord** dans la barre latérale.

Résultat : la page **Tableau de bord** s’affiche.

Le lien d’une invitation est valable 48 heures. Pour en savoir plus : [Se connecter](README.md#se-connecter) et [Modifier votre profil](accounts.md#modifier-votre-profil).

### Étape 2 : se repérer

Objectif : vous savez où trouver les rubriques, l’aide et votre site.

Où : **Tableau de bord**.

1. Regardez la barre latérale, à gauche. La partie haute réunit les rubriques du travail quotidien, comme **Contenu**, **Médias** et **Contact**. Sous le trait se trouvent **E-mail**, **Utilisateurs**, **Paramètres** et **Modules**.
2. Choisissez **Aide**, à côté du titre de la page. Le manuel s’ouvre au chapitre de la page où vous êtes.
3. Choisissez **Voir le site web** dans la barre du haut. Votre site public s’ouvre dans un nouvel onglet.
4. Sélectionnez le champ de recherche **Rechercher ou accéder à…** ou appuyez sur Ctrl K (⌘K sur Mac). La recherche trouve des pages de l’espace d’administration, des paramètres et des contenus.

Résultat : vous accédez à chaque rubrique par la barre latérale ou par la recherche.

Pour en savoir plus : [Se repérer dans l’espace d’administration](help.md#se-repérer-dans-lespace-dadministration).

### Étape 3 : renseigner le nom du site et son propriétaire

Objectif : le nom du site est correct, le pied de page et les mentions légales affichent les coordonnées du propriétaire, et les demandes de contact arrivent dans la bonne boîte aux lettres.

Où : **Paramètres › Site web**. Seule l’administration peut ouvrir cette page.

1. Dans la section **Site**, saisissez le nom sous **Nom du site**. Vérifiez **Langue par défaut** et **Langues actives**. Choisissez **Enregistrer** dans cette section. Tant que vous n’avez rien modifié, le bouton **Enregistrer** reste inactif et il n’y a rien à enregistrer.
2. Faites défiler la page jusqu’à **Propriétaire du site**. Remplissez **Entreprise**, **Personnes et rôles**, **Adresse** et **Contacts publics**.
3. Sous **Destinataires internes**, saisissez une adresse pour **Destinataires des demandes de contact** et une pour **Destinataires des avis système**. **Ajouter une adresse** permet d’en saisir d’autres.
4. Sous **Mentions légales**, remplissez ce qui concerne le propriétaire, par exemple **Numéro d'immatriculation** ou **Numéro de TVA**.
5. Vérifiez l’**Aperçu**. Il montre le pied de page et les mentions légales avec ce que vous avez saisi.
6. Choisissez **Enregistrer** à la fin du formulaire.

Résultat : le pied de page et les mentions légales du site affichent ces coordonnées. Les adresses internes n’y figurent jamais.

Pour en savoir plus : [Renseigner les coordonnées du propriétaire](website.md#renseigner-les-coordonnées-du-propriétaire).

### Étape 4 : configurer l’envoi des e-mails

Objectif : votre site envoie ses e-mails, c’est-à-dire les invitations, les réponses aux demandes de contact et les notifications.

Où : **E-mail › Paramètres**. Seule l’administration peut ouvrir cette page.

1. Dans la section **Compte expéditeur**, sous **Identité du compte**, remplissez **Nom du compte** et **Nom de l’expéditeur**. Les destinataires voient le nom de l’expéditeur.
2. Sous **Courrier sortant (SMTP)**, saisissez les valeurs de votre fournisseur de messagerie : **Hôte du serveur**, **Port**, **Sécurité de connexion**, **Nom d’utilisateur** et **Nouveau mot de passe**.
3. Choisissez **Enregistrer** à la fin de chaque section modifiée.
4. Sous **Vérification SMTP**, choisissez **Vérifier et activer SMTP**.
5. Sous **Envoyer un message test**, sélectionnez une adresse de l’étape 3 dans **E-mail du destinataire** et choisissez **Envoyer le message test**.
6. Ouvrez **E-mail › Boîte d’envoi**. Le message de test figure dans l’onglet **Envoyés**.

Résultat : le message « La vérification SMTP a réussi et ce compte est maintenant sélectionné. » s’affiche. Le message de test est arrivé dans votre boîte aux lettres.

Si la section indique déjà **Connexion vérifiée**, le compte est configuré. Envoyez alors seulement le message de test. Pour en savoir plus : [Configurer le compte expéditeur](email.md#configurer-le-compte-expéditeur).

### Étape 5 : vérifier les mentions légales et la politique de confidentialité

Objectif : les textes juridiques de votre site sont corrects avant l’arrivée des visiteurs.

Où : **Paramètres › Mentions légales et confidentialité**.

1. Sous **Textes juridiques**, regardez le statut de **Mentions légales** et de **Politique de confidentialité** dans chaque langue. Avec **Texte de départ**, le site affiche le texte fourni à l’installation, complété par les coordonnées de l’étape 3.
2. Choisissez un texte juridique dans une langue et lisez-le.
3. Corrigez **Titre** et **Texte (Markdown)** si quelque chose est inexact. Choisissez ensuite **Enregistrer le brouillon** dans tous les cas, même si vous laissez le texte tel quel. Un texte fourni avec le site n’est pas encore un brouillon. Sans brouillon, il n’y a pas d’aperçu et le bouton **Publier** reste inactif.
4. Choisissez **Afficher l’aperçu** et vérifiez le brouillon.
5. Choisissez **Publier** et confirmez avec **Publier**.
6. Recommencez pour chaque langue de votre site.

Résultat : sous **Textes juridiques**, les mentions légales et la politique de confidentialité affichent **Publié** avec la date dans chaque langue de votre site.

Les textes fournis avec le site sont des modèles. Faites-les vérifier par un professionnel du droit avant la mise en ligne du site. Pour en savoir plus : [Modifier et publier un texte juridique](website.md#modifier-et-publier-un-texte-juridique).

### Étape 6 : importer une image et la décrire

Objectif : votre image se trouve dans la médiathèque et a une description.

Où : **Médias**.

1. Choisissez **Importer des fichiers** ou faites glisser le fichier sur la zone de dépôt.
2. Attendez que la liste **Téléversements** affiche **Prête**.
3. Sur l’image, choisissez **Afficher les détails**.
4. Sélectionnez la **Langue**. Remplissez **Titre** et **Texte alternatif**. Le texte alternatif dit ce que montre l’image. Il est lu à voix haute aux personnes qui ne peuvent pas la voir.
5. Choisissez **Enregistrer**.

Résultat : l’image porte la mention **Non publié**. Les visiteurs ne la voient pas encore. Vous la publiez à l’étape 8, en même temps que la page.

Pour en savoir plus : [Importer des fichiers](media.md#importer-des-fichiers) et [Décrire une image](media.md#décrire-une-image).

### Étape 7 : écrire votre première page

Objectif : votre page est enregistrée avec un texte et une image.

Où : **Contenu › Pages**.

1. Choisissez **Nouveau**. Dans la fenêtre **Choisir le type de contenu**, choisissez **Créer une page**.
2. Sélectionnez l’onglet de la langue dans laquelle vous écrivez. Remplissez **Titre**, **Identifiant URL** et **Description courte**.
3. Sous **Blocs**, sélectionnez **Texte** comme **Type de bloc** et choisissez **Ajouter un bloc**. Écrivez votre texte dans le champ **Texte**.
4. Sélectionnez **Image** comme **Type de bloc** et choisissez **Ajouter un bloc**. Choisissez **Choisir dans la médiathèque** et reprenez votre image de l’étape 6 avec **Utiliser l’image**.
5. Choisissez **Enregistrer**.
6. Vérifiez les blocs avec **Aperçu**. **Retour à la modification** vous ramène au formulaire.

Résultat : la page a le statut **Brouillon**. Les visiteurs ne la voient pas encore.

Pour en savoir plus : [Créer une page](content.md#créer-une-page).

### Étape 8 : placer la page dans la structure et la publier

Objectif : la page a une adresse et elle est publique.

Où : la page ouverte sous **Contenu › Pages**. Seule l’administration peut placer une page. Le profil **Rédaction** permet aussi de publier.

1. Dans la section **Où cela apparaît-il ?**, choisissez **+ Placer dans la structure…**.
2. Sous **Zone de menu**, sélectionnez le menu auquel la page appartient, par exemple la navigation principale. Réglez **Entrée parente** et **Position**.
3. Vérifiez l’**Aperçu de l'adresse** et choisissez **Placer**.
4. Choisissez **Publier** en haut de la page.
5. Si la fenêtre cite votre image, choisissez **Publier avec 1 image**. L’image est alors publiée elle aussi. Si la fenêtre n’en cite aucune, choisissez **Confirmer**.

Résultat : la page a le statut **Publié**. Elle figure dans le menu choisi et les visiteurs y accèdent à l’adresse indiquée par l’aperçu de l’adresse.

Pour en savoir plus : [Placer une page dans le menu (administration)](content.md#placer-une-page-dans-le-menu-administration) et [Publier une page](content.md#publier-une-page).

### Étape 9 : vérifier le site et le formulaire de contact

Objectif : vous avez vu ce que voient les visiteurs. Une demande vous parvient et votre réponse parvient à son expéditeur.

Où : **Voir le site web**, puis **Contact › Demandes de contact**. Outre l’administration, le profil **Service contact** permet de répondre aux demandes.

1. Choisissez **Voir le site web** dans la barre du haut. Ouvrez votre nouvelle page. Vérifiez le texte, l’image, le pied de page et les mentions légales.
2. Ouvrez le formulaire de contact de votre site. Envoyez une demande de test avec une adresse e-mail qui vous appartient.
3. Revenez dans l’espace d’administration. Dans la barre latérale, un nombre à côté de **Demandes de contact** compte les nouvelles demandes. Les destinataires de l’étape 3 reçoivent aussi un e-mail.
4. Ouvrez **Contact › Demandes de contact**, puis la demande. Écrivez votre réponse dans le champ **Réponse** et choisissez **Envoyer et marquer comme traitée**.
5. Consultez la boîte aux lettres de l’adresse utilisée : la réponse est arrivée.

Résultat : la page, le formulaire de contact et les e-mails fonctionnent ensemble.

Pour en savoir plus : [Lire une demande et y répondre](contact.md#lire-une-demande-et-y-répondre).

### Étape 10 : inviter un ou une collègue

Objectif : une deuxième personne peut se connecter et prendre en charge ses tâches.

Où : **Utilisateurs**. Seule l’administration peut ouvrir cette page.

1. Choisissez **Inviter un collaborateur**.
2. Saisissez l’**Adresse e-mail**. Remplissez **Nom affiché (facultatif)** si vous le souhaitez.
3. Sous **Langue**, sélectionnez la langue de l’invitation et de l’espace d’administration pour cette personne.
4. Sous **Profils**, cochez au moins un profil. Avec **Rédaction**, la personne travaille sur les pages, les articles et les médias. Avec **Service contact**, elle répond aux demandes de contact. Avec **Administration**, elle a tous les droits.
5. Choisissez **Envoyer l’invitation**.

Résultat : le compte figure dans la liste avec le statut **En attente**. La personne reçoit un lien qui lui permet de définir son mot de passe dans les 48 heures.

Pour en savoir plus : [Inviter un membre de l’équipe](accounts.md#inviter-un-membre-de-léquipe).

## États et signification

Vous rencontrez ces états au fil des dix étapes.

| État | Où | Signification |
| --- | --- | --- |
| **Connexion vérifiée** | **E-mail › Paramètres** | Le site atteint le serveur de votre fournisseur de messagerie. |
| **Texte de départ** | **Textes juridiques** | Le site affiche le texte fourni à l’installation. Vous n’avez pas encore publié votre propre texte. |
| **Non publié** | **Médias** | L’image est protégée. Le site ne l’affiche pas. |
| **Brouillon** | **Contenu › Pages** | La page est enregistrée et n’est pas publique. |
| **Non placé** | **Contenu › Pages** | La page n’a pas encore de place dans la structure et n’a donc pas d’adresse. |
| **Publié** | **Contenu › Pages** | Les visiteurs voient la page. |
| **En attente** | **Utilisateurs** | La personne est invitée et n’a pas encore défini son mot de passe. |

## Erreurs et solutions

- Le lien de votre invitation a expiré. Demandez une nouvelle invitation à la personne qui vous l’a envoyée.
- Une rubrique citée dans ce guide manque dans la barre latérale. Votre compte n’a pas le profil **Administration**, ou le module est désactivé sous **Modules**.
- **Vérifier et activer SMTP** reste inactif. Enregistrez d’abord vos modifications.
- **E-mail du destinataire** ne propose aucune adresse. Saisissez une adresse sous **Destinataires internes**, comme à l’étape 3.
- **+ Placer dans la structure…** manque sur la page. Seule l’administration voit cette action.
- La page est publiée et aucune adresse n’y mène. Elle a le statut **Non placé**. Suivez les trois premiers points de l’étape 8.
- L’image manque sur le site. Ouvrez-la sous **Médias** avec **Afficher les détails** et choisissez **Publier l’aperçu**.
- Vous avez publié trop tôt. Sur la page, choisissez **Dépublier**. La page redevient un brouillon.

## Paramètres associés

Après les dix étapes, vous pouvez continuer ainsi :

- Les couleurs et la police du site se règlent sous **Paramètres › Apparence**. Voir [Choisir les couleurs et la police](website.md#choisir-les-couleurs-et-la-police).
- D’autres pages, d’autres langues pour une page et le menu : voir [Contenu](content.md).
- Des articles avec une date, des catégories et des étiquettes : voir [Blog](blog.md).
- Les abonnés et les campagnes : voir [Newsletter](newsletter.md).
- Les modules utilisés par votre site : voir [Modules](README.md#modules).

Les tâches du quotidien sont décrites dans [Tâches courantes](use-cases.md). Retour à l’[accueil du manuel](README.md).
