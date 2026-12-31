# Paramètres

Dans la barre latérale, ouvrez **Paramètres** pour régler le nom et les langues du site, les coordonnées du propriétaire, les couleurs, la police, les textes juridiques, le bandeau de cookies et la protection des formulaires contre le spam. Des liens vous mènent aussi aux réglages propres à chaque module.

Les tâches de ce chapitre reviennent à l’administration, à une exception près : [Modifier et publier un texte juridique](#modifier-et-publier-un-texte-juridique) est aussi ouvert au profil Rédaction. Avec ce profil, **Mentions légales et confidentialité** n’affiche que les textes juridiques. Les conditions générales, la mention de modèle et le bandeau de cookies de cette page restent à l’administration. En lecture seule, vous verrez « Vous pouvez consulter ces paramètres, mais pas les modifier. »

## Tâches

### Trouver un réglage

1. Ouvrez **Paramètres › Tous les paramètres**.
2. Sous **Plateforme**, choisissez **Site web**, **Apparence**, **Mentions légales et confidentialité**, **Protection des formulaires** ou **Sécurité**. Chaque carte résume les réglages actuels.
3. Pour un module, cherchez sa ligne dans le tableau **Paramètres des modules** sous les cartes et choisissez **Ouvrir**.

Vous pouvez aussi ouvrir la recherche avec Ctrl K (⌘K sur Mac) et saisir le nom du champ pour y accéder directement.

### Enregistrer une section

Chaque section indique le nombre de modifications en attente et dispose de ses propres boutons **Enregistrer** et **Annuler les modifications**. Enregistrer une section laisse les autres intactes.

### Modifier le nom et les langues du site

1. Ouvrez **Paramètres › Site web**.
2. Dans la section **Site**, modifiez **Nom du site**.
3. Choisissez la **Langue par défaut**.
4. Sous **Langues actives**, cochez les langues utiles à la rédaction et aux échanges. La langue par défaut reste toujours active. Pour la désactiver, choisissez d’abord une autre langue par défaut.
5. Choisissez **Enregistrer** dans cette section.

Les langues du site public sont définies lors de sa création. Cocher une langue ici n’en ajoute aucune. Voir [Langues actives](website-languages.md).

Le logo est défini à la création du site. Vous ne pouvez pas le modifier ici.

### Choisir l’image de partage par défaut

Cette image accompagne le partage d’une page qui n’a pas d’image propre.

1. Ouvrez **Paramètres › Site web**.
2. Sous **Image de partage par défaut**, utilisez **Choisir l’image de partage** pour sélectionner une image dans la médiathèque.
3. Choisissez **Enregistrer**.

L’image doit être publique et mesurer au moins 1 200 × 630 pixels. Si l’espace d’administration refuse l’image, demandez au support technique de la préparer pour le partage. **Supprimer l’image de partage** annule votre choix.

### Renseigner les coordonnées du propriétaire

Ces renseignements servent à composer le pied de page et les mentions légales et à définir les destinataires internes des e-mails.

1. Ouvrez **Paramètres › Site web** et descendez jusqu’à **Propriétaire du site**.
2. Les liens sous **Sections** donnent accès à **Entreprise**, **Personnes et rôles**, **Adresse**, **Contacts publics**, **Destinataires internes**, **Envoi des e-mails**, **Mentions légales** et **Développement du site web et agence**.
3. Remplissez les champs. Pour compléter la liste des personnes ou des adresses e-mail, choisissez **Ajouter un représentant** ou **Ajouter une adresse**. **Identique au propriétaire** reprend les coordonnées du propriétaire pour le rôle choisi.
4. Consultez l’**Aperçu** pour vérifier le pied de page et les mentions légales avant même d’enregistrer.
5. Choisissez **Enregistrer**.

Les champs sous **Destinataires internes** et **Envoi des e-mails** portent la mention « Interne : jamais affiché sur le site web. » Les destinataires indiqués reçoivent les demandes de contact et les notifications du système et de la modération.

Laissez vides les adresses d’expédition, de retour et de réponse pour utiliser les paramètres du serveur. Si le serveur ne précise pas d’adresse de retour ou de réponse, le site utilise celle de l’expéditeur pour ce champ.

### Choisir les couleurs et la police

1. Ouvrez **Paramètres › Apparence**.
2. Sous **Couleurs et police**, renseignez **Couleur principale**, **Couleur secondaire** et **Couleur tertiaire** au format `#rrggbb` ou utilisez le sélecteur à côté de chaque champ. Un champ vide conserve la couleur du thème.
3. Sous **Police**, choisissez **Police du projet**, **Police système** ou **Police à empattements**.
4. Comparez **Aperçu clair** et **Aperçu sombre**. Pour chaque couleur, vérifiez le contraste indiqué et sa conformité au niveau AA (4,5:1).
5. Choisissez **Enregistrer**.

Si le contraste est insuffisant, l’encadré « Contraste corrigé automatiquement » détaille les ajustements du site. Si vous voyez « Ces couleurs ne permettent pas d'atteindre le contraste requis », aucune correction automatique n’est possible. Choisissez d’autres couleurs.

### Modifier et publier un texte juridique

1. Ouvrez **Paramètres › Mentions légales et confidentialité**.
2. Sous **Textes juridiques**, repérez **Mentions légales**, **Politique de confidentialité** ou **Conditions générales**, puis choisissez une langue.
3. Modifiez **Titre** et **Texte (Markdown)**. Le titre sert déjà de titre de page. Ne commencez aucune ligne du texte par `#`.
4. Pour insérer les coordonnées à jour du propriétaire, utilisez les **Variables**. Recopiez chaque variable entre doubles accolades, exactement comme dans la liste.
5. Choisissez **Enregistrer le brouillon**.
6. Choisissez **Afficher l’aperçu** pour voir le brouillon enregistré tel qu’il apparaîtra sur le site.
7. Choisissez **Publier** et confirmez avec **Publier**. Le nouveau texte remplace aussitôt l’ancien sur le site.

Un commentaire est une note dans le texte que les visiteurs ne voient pas. Il commence par `<!--` et se termine par `-->`. S’il manque la fin, tous les commentaires de ce texte apparaissent sur le site et un avertissement s’affiche au-dessus de l’aperçu. Ajoutez alors `-->` à la fin du commentaire, enregistrez le brouillon et vérifiez de nouveau l’aperçu avant de publier.

Chaque langue a son propre texte. Recommencez pour toutes les langues du site.

### Afficher les conditions générales et la mention de modèle

1. Ouvrez **Paramètres › Mentions légales et confidentialité**.
2. Sous **Pages juridiques**, cochez **Afficher les conditions générales**. Cette option suppose que les conditions générales existent dans la langue par défaut.
3. Cochez ou décochez **Afficher la mention de modèle sur les pages juridiques**.
4. Choisissez **Enregistrer**.

### Activer le bandeau de cookies

1. Ouvrez **Paramètres › Mentions légales et confidentialité**.
2. Sous **Avis relatif aux cookies**, activez **Afficher l’avis sur les cookies**.
3. Si vous le souhaitez, rédigez un texte de 400 caractères au maximum par langue. Laissez le champ vide pour reprendre le texte standard.
4. Choisissez **Enregistrer**.

Le bandeau renvoie à la politique de confidentialité. Les vidéos externes ne se chargent qu’avec l’accord du visiteur. Si vous avez rédigé votre propre politique de confidentialité, adaptez-la pour expliquer le fonctionnement du bandeau et des vidéos.

### Protéger les formulaires contre les indésirables

1. Ouvrez **Paramètres › Protection des formulaires**.
2. Sous **Protection contre le spam**, réglez **Épreuve de vérification** sur **Désactivée**, **Sur le formulaire de contact** ou **Sur tous les formulaires**.
3. Sous **Mots de spam**, saisissez un terme dans **Nouveau mot de spam** puis choisissez **Ajouter**. Les demandes contenant un mot de la liste sont classées comme indésirables. Pour retirer un mot, utilisez son bouton de suppression.
4. Choisissez **Enregistrer** dans cette section.
5. Sous **Budgets**, saisissez des nombres entiers dans **Demandes acceptées par heure** et **E-mails en attente au maximum**, puis choisissez **Enregistrer**.

La limite **E-mails envoyés par heure** se règle sous **E-mail › Paramètres**, voir [E-mail](email.md).

### Définir la durée de connexion du personnel

1. Ouvrez **Paramètres › Sécurité**.
2. Sous **Rester connecté**, renseignez **Durée de connexion en jours**. Choisissez entre 1 et 365 jours. La valeur initiale est de 14 jours.
3. Choisissez **Enregistrer**.

Plus bas, **Appareils connectés** recense les appareils de votre propre compte. Choisissez **Déconnecter** pour fermer une session ou **Déconnecter tous les autres appareils** pour garder uniquement celle en cours.

## États et signification

Pour chaque langue, une pastille indique où en est le texte juridique.

- **Texte de départ** indique que vous n’avez encore rien publié. Le site affiche le texte fourni à l’installation.
- **Brouillon en attente** signale un brouillon enregistré qui reste à publier.
- **Publié** indique que votre texte est en ligne.

Sous **Tous les paramètres**, une pastille comme « À vérifier : 1 » sur **Mentions légales et confidentialité** signale un brouillon devenu impossible à publier. Une version plus récente a été mise en ligne depuis le début de la rédaction.

Dans **Paramètres des modules**, chaque module porte la mention **Activé**, **Désactivé** ou **Toujours actif**. Pour un module désactivé, la ligne indique « Activez le module pour modifier ses paramètres. » et propose un lien vers **Modules**.

## Erreurs et solutions

- Texte juridique publié trop tôt ? Rouvrez-le, corrigez-le, enregistrez le brouillon et publiez à nouveau.
- « Ce brouillon ne peut plus être publié » indique qu’une version plus récente est en ligne. Choisissez **Continuer comme nouveau brouillon**, comparez avec la version publique et reprenez les passages utiles.
- Si vous voyez « Quelqu’un d’autre a modifié ce texte », rien n’a été enregistré. Copiez votre texte, choisissez **Recharger le texte actuel** et reportez vos modifications.
- Si la page indique « Le résultat de l’enregistrement est inconnu. », vos modifications sont encore visibles. Choisissez **Réessayer d’enregistrer** ou vérifiez les données conservées avec **Recharger les données enregistrées**. Attention, le rechargement remplace votre brouillon.
- Langue désactivée par erreur ? Cochez-la à nouveau sous **Langues actives** et enregistrez.
- Si des demandes légitimes sont classées comme indésirables, retirez le terme en cause sous **Mots de spam**, puis libérez la demande dans **Demandes de contact** (voir [Contact](contact.md)).

## Paramètres associés

Chaque module a ses propres réglages. Pour le formulaire de contact, voir [Contact](contact.md). Pour les autres modules, voir [E-mail](email.md), [Newsletter](newsletter.md), [Blog](blog.md), [Commentaires](comments.md), [Clients](customers.md) et [Statistiques](statistics.md). Seule l’administration peut activer ou désactiver des modules sous **Modules**. Pour les comptes du personnel, voir [Utilisateurs](accounts.md).

Retour au [sommaire du manuel](README.md).
