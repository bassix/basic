# Newsletter

Le module Newsletter recueille les inscriptions faites avec le formulaire de la page de contact et permet d’envoyer des campagnes par e-mail. Seuls les abonnés qui ont confirmé leur adresse reçoivent les campagnes. Dans la barre latérale, ouvrez **Newsletter** pour accéder à **Abonnés**, **Listes**, **Segments**, **Campagnes** et **Paramètres**.

Le profil Rédaction permet de préparer une campagne, d’en consulter l’aperçu et d’envoyer des tests. Tout le reste revient à l’administration, comme l’indiquent les titres.

Après la restauration, les campagnes restent suspendues jusqu’à ce que le responsable du site fournisse la liste des désabonnements ou autorise explicitement l’envoi.

## Tâches

### Retrouver un abonné (administration)

1. Ouvrez **Newsletter › Abonnés**.
2. Saisissez une adresse dans **Rechercher par adresse** ou utilisez les filtres **Statut**, **Langue**, **Liste**, **Inscrit à partir du** et **Inscrit jusqu’au**.
3. Ouvrez une ligne pour consulter les **Détails**, les **Listes** de l’abonné et son **Historique du consentement**.

Les cartes au-dessus de la liste indiquent les effectifs et les **Inscriptions durant cette heure**. Si la limite horaire est atteinte, le site refuse les nouvelles inscriptions jusqu’à la fin de l’heure en cours. Un avis précise quand elles reprendront.

### Inscrire une personne (administration)

Au préalable : le compte expéditeur affiche **Connexion vérifiée** ([étape 4 du Démarrage rapide](quick-start.md#étape-4-configurer-lenvoi-des-e-mails)). L’e-mail de confirmation part par ce compte.

1. Sous **Newsletter › Abonnés**, choisissez **Ajouter un abonné**.
2. Renseignez **Adresse e-mail** et choisissez la **Langue** de l’e-mail de confirmation et de la newsletter.
3. Cochez les **Listes** auxquelles inscrire la personne.
4. Choisissez **Ajouter un abonné**.

La personne reçoit un e-mail de confirmation. Elle ne recevra la newsletter qu’après avoir confirmé son adresse. Le site refuse les adresses déjà inscrites, effacées sur demande ou à l’origine d’échecs de distribution répétés.

### Importer des abonnés depuis un fichier (administration)

1. Sous **Newsletter › Abonnés**, choisissez **Importer**.
2. Sélectionnez un fichier CSV ou déposez-le sur le champ. La colonne `email` est obligatoire. Les colonnes `name`, `locale`, `list`, `consented_at`, `source` et `evidence` sont facultatives.
3. Sous **Importer comme**, choisissez **En attente : envoyer l’e-mail de confirmation**. Ne choisissez **Confirmé : je dispose d’une preuve de consentement** que si vous pouvez justifier le consentement. Décrivez alors la preuve dans le champ qui apparaît.
4. Choisissez **Importer**.

Le fichier peut contenir jusqu’à 50 000 lignes et peser jusqu’à 5 Mo. Le bilan indique les **Lignes lues**, les **Abonnés créés**, les **E-mails de confirmation en attente d’envoi** et les **Lignes ignorées**, avec un motif pour chaque ligne écartée.

Si un délai s’affiche lors de l’ajout ou de l’importation d’abonnés, attendez avant de réessayer. Si vous envoyez le formulaire avec une adresse électronique invalide ou sans la preuve de consentement requise, le message d’erreur du champ remplace le délai.

### Exporter les abonnés (administration)

1. Sous **Newsletter › Abonnés**, filtrez la liste selon vos besoins. Sur téléphone, ouvrez d’abord **Filtres**.
2. Choisissez **Exporter en CSV**.

Pour remettre ses données à une seule personne, ouvrez sa fiche et choisissez **Télécharger les données personnelles**. Les autres endroits où la personne peut figurer sont décrits dans [Données personnelles : accès et effacement](personal-data.md).

### Modifier les inscriptions aux listes (administration)

Pour une personne, ouvrez sa fiche, cochez ou décochez les listes puis choisissez **Enregistrer les listes**.

Pour plusieurs personnes, procédez ainsi.

1. Cochez les lignes ou choisissez **Tout sélectionner sur cette page**. Si le filtre trouve aussi des personnes sur d’autres pages, vous pouvez sélectionner tous les résultats.
2. Choisissez **Ajouter à une liste …** ou **Retirer d’une liste …**, puis la liste voulue.
3. En cas d’ajout, cochez la case attestant que les personnes ont donné leur accord. Terminez par **Ajouter à la liste** ou **Retirer de la liste**.

### Créer des listes et des segments (administration)

Une liste regroupe des abonnés, par exemple par thème. Les abonnés retrouvent les listes publiques dans le formulaire d’inscription et dans leurs paramètres personnels de newsletter. Vous remplissez vous-même les listes privées.

1. Sous **Newsletter › Listes**, choisissez **Nouvelle liste**.
2. Saisissez une **Clé** composée de lettres minuscules, de chiffres et de traits d’union. Elle sert à l’importation et à l’exportation. Sous **Nom par langue**, indiquez au moins un nom.
3. Pour rendre la liste publique, cochez **Proposer cette liste dans le formulaire d’inscription et dans les préférences de l’abonné pour la newsletter**.
4. Choisissez **Enregistrer la liste**.

Un segment est un filtre enregistré qui sélectionne les abonnés confirmés selon la liste, la langue, la source et les dates d’inscription. Sous **Newsletter › Segments**, choisissez **Nouveau segment**, réglez le filtre puis choisissez **Enregistrer le segment**.

### Rédiger une campagne

1. Sous **Newsletter › Campagnes**, choisissez **Nouvelle campagne**.
2. Renseignez **Nom de la campagne**. Seule votre équipe le verra.
3. Sous **Langues**, choisissez une langue. Remplissez **Objet**, éventuellement **Texte d’aperçu dans la boîte de réception**, puis **Message**. Le texte dans la langue par défaut est obligatoire. Il remplace toute traduction manquante.
4. Choisissez **Enregistrer**. Avec **Aperçu**, vérifiez le rendu sur téléphone ou ordinateur, en mode clair ou sombre, avec ou sans nom.

L’aide sous **Message** explique la mise en forme. Insérez `{{name}}` pour afficher le nom enregistré ou `{{name|cher lecteur}}` pour afficher « cher lecteur » si le nom manque. Seules les images déjà publiées dans la médiathèque sont admises. Ajoutez-les avec **Insérer une image** (voir [Médias](media.md)).

### Envoyer un test

1. Enregistrez la campagne.
2. Choisissez **Envoyer un test**, cochez jusqu’à cinq adresses internes puis choisissez **Envoyer le test**.

Seuls les destinataires internes indiqués dans les coordonnées du propriétaire reçoivent les tests. Les abonnés n’en reçoivent jamais. Si aucune adresse n’est définie, la fenêtre le signale. L’administration y trouve **Ouvrir Propriétaire du site**. Avec le profil Rédaction, demandez à l’administration d’en saisir une. Vous devez tester le texte enregistré avant d’envoyer la campagne.

### Envoyer ou planifier une campagne (administration)

Au préalable : au moins un abonné a le statut **Confirmé**. Le compte expéditeur affiche **Connexion vérifiée** ([étape 4 du Démarrage rapide](quick-start.md#étape-4-configurer-lenvoi-des-e-mails)), et **Destinataires internes** contient une adresse pour le test ([étape 3](quick-start.md#étape-3-renseigner-le-nom-du-site-et-son-propriétaire)).

1. Sous **Destinataires**, cochez les listes voulues. Pour toucher tous les abonnés confirmés, ne cochez aucune liste. Vous pouvez aussi choisir **Restreindre par un segment**. Enregistrez.
2. Choisissez **Envoyer ou planifier**.
3. Sous **Quand**, choisissez **Maintenant** ou **Plus tard**. Pour un envoi différé, indiquez la date et l’heure dans le fuseau horaire du site.
4. Vérifiez le nombre de destinataires et la durée estimée, puis confirmez avec **Envoyer à … abonnés**.

Une fois l’envoi planifié, le texte est figé. Toute personne qui se désinscrit avant le départ de son e-mail est écartée de l’envoi.

### Suspendre, reprendre ou annuler un envoi (administration)

Pendant l’envoi, choisissez **Mettre en pause**. Avec **Reprendre**, l’envoi continue là où il s’était arrêté, sans doublons. **Annuler la campagne** arrête tous les e-mails encore en attente. Impossible de rappeler ceux déjà partis.

### Vérifier les échecs (administration)

Dans une campagne en cours d’envoi ou déjà envoyée, ouvrez **Voir les destinataires** ou **Afficher les échecs**. Vous pouvez alors choisir **Réessayer les messages en échec de cette campagne**.

## États et signification

Pour les abonnés, consultez les mentions suivantes.

- **En attente** indique que la personne inscrite n’a pas encore confirmé son adresse. Elle ne reçoit aucune campagne.
- **Confirmé** signifie que l’abonné reçoit les campagnes.
- **Désinscrit** indique que la personne a quitté la newsletter. Elle seule peut se réinscrire sur le site.
- **Non distribuable** signale un échec définitif de distribution à cette adresse.
- **Bloqué** signifie que vous avez bloqué l’adresse. Même après une nouvelle inscription, elle ne recevra plus la newsletter.
- **Corbeille** suspend tout envoi de newsletter et invalide le lien de confirmation.

Pour les campagnes, les états indiquent la progression de l’envoi.

- **Brouillon** correspond à la rédaction. Enregistrer une campagne planifiée la ramène à cet état.
- **Planifiée** signifie que la campagne attend l’heure prévue.
- **En cours d’envoi** indique que les e-mails partent.
- **En pause** signale une interruption. Une note en précise la cause, par exemple une suspension sous **E-mail › Paramètres** ou trop d’e-mails retournés.
- **Envoyée** et **Annulée** indiquent une campagne terminée. Vous ne pouvez plus la modifier, mais vous pouvez en créer une copie avec **Dupliquer**.
- **Partiellement envoyé** signale que certains envois ont échoué.

Un e-mail marqué « Envoyé » a été accepté par le serveur de messagerie. Son arrivée dans la boîte de réception reste incertaine.

## Erreurs et solutions

- Abonné mis à la corbeille par erreur ? Sous **Corbeille**, sélectionnez la personne et choisissez **Restaurer**. Elle retrouve son état précédent.
- Pour effacer les données d’une personne, mettez sa fiche à la corbeille puis choisissez **Supprimer définitivement**. Seule subsiste une empreinte brouillée de l’adresse, illisible, pour qu’une importation ne la réinscrive pas par erreur. L’effacement est irréversible. Les autres endroits sont décrits dans [Données personnelles : accès et effacement](personal-data.md).
- Si vous modifiez une campagne planifiée, l’enregistrement annule la planification. Envoyez un nouveau test puis planifiez à nouveau la campagne.
- Mauvaises listes de destinataires ? Suspendez ou annulez immédiatement la campagne. Les e-mails déjà partis ne peuvent plus être rappelés.
- Supprimer une liste conserve les abonnés mais efface définitivement leurs liens avec cette liste. Impossible de supprimer une liste encore utilisée par un brouillon, une campagne planifiée ou un envoi en cours.

## Paramètres associés

Seule l’administration voit les paramètres. Sous **Newsletter › Paramètres**, vérifiez si l’envoi est prêt et si le formulaire d’inscription apparaît sur le site. Il reste masqué si le module est désactivé, si aucun compte expéditeur n’est prêt, si l’envoi est suspendu, si trop de retours ont déclenché un blocage de sécurité ou si aucune liste n’est publique.

L’envoi dépend de la vérification du compte expéditeur et de l’état de la distribution dans [E-mail](email.md). Les adresses internes de test figurent dans les coordonnées du propriétaire sous [Paramètres](website.md). Seule l’administration peut modifier les deux. Elle peut aussi activer ou désactiver la newsletter sous **Modules**. La désactivation ne supprime rien.

Retour au [sommaire du manuel](README.md).
