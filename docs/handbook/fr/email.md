# E-mail

Le site garde la trace de chaque envoi, qu’il s’agisse d’une réponse à une demande de contact, d’une newsletter, d’une invitation, d’un lien de réinitialisation ou d’une notification. Vous pouvez vérifier si un e-mail est parti, le renvoyer au besoin et régler la boîte aux lettres utilisée pour l’envoi. En bas de la barre latérale, **E-mail** regroupe **Boîte d’envoi**, **Distribution** et **Paramètres**.

Les tâches de ce chapitre reviennent à l’administration, à une exception près : [Vérifier un envoi](#vérifier-un-envoi). Toute personne ayant accès à l’espace d’administration peut ouvrir **Boîte d’envoi**. Les profils Rédaction et Service contact voient uniquement l’état des e-mails de leur domaine. Le profil Administration donne en plus accès aux destinataires, au contenu, aux actions et aux rubriques **Distribution** et **Paramètres**. Une pastille près de **Boîte d’envoi** signale les échecs, par exemple « échoués : 2 ».

## Tâches

### Vérifier un envoi

1. Ouvrez **E-mail › Boîte d’envoi**.
2. Choisissez **Tous**, **Problèmes**, **En attente** ou **Envoyés**. L’onglet **Copie non enregistrée** apparaît uniquement si des copies réclament votre attention.
3. Utilisez **Rechercher un destinataire ou un objet**. Avec le profil Rédaction ou Service contact, le champ s’appelle **Rechercher un objet** et ne trouve aucun destinataire. Sous **Filtres**, précisez au besoin **Type**, **Envoyé à partir du** et **Envoyé jusqu’au**.
4. Ouvrez l’e-mail. La pastille du haut indique son état. Pour l’administration, **Acheminement** retrace les étapes dans l’ordre chronologique. Avec le profil Rédaction ou Service contact, la page indique à la place « Vos autorisations n’affichent que l’état d’un message. »

En cas de problème, un encadré en haut de page indique à l’administration la cause et la marche à suivre, par exemple « Vérifiez l’adresse du destinataire. »

### Renvoyer un e-mail

1. Ouvrez l’e-mail dans la **Boîte d’envoi**.
2. Choisissez **Envoyer à nouveau** et confirmez.
3. Pour suivre l’envoi, choisissez **Ouvrir le nouveau message**.

Le site recompose l’e-mail à partir de sa source. Son contenu peut donc différer du premier, qui reste dans la liste. Si l’issue du premier envoi est inconnue, demandez d’abord au destinataire s’il l’a reçu, pour éviter un double envoi. Si la source est supprimée définitivement, un commentaire par exemple, l’e-mail ne peut pas être renvoyé.

### Consulter un e-mail envoyé

Ouvrez l’e-mail. Sous **Contenu**, consultez **Prévisualisation HTML** et **Prévisualisation en texte brut**. Pour enregistrer l’e-mail dans un fichier, choisissez **Télécharger .eml**. Le site ne conserve jamais le contenu des e-mails comportant un lien personnel, comme les invitations et les réinitialisations de mot de passe. Il ne peut donc pas l’afficher. Il en va de même d’une notification concernant un commentaire ou une demande de contact attribuée dès que le commentaire, le compte de son auteur ou la demande est supprimé définitivement : l’entrée reste avec le destinataire, l’heure et l’état, sans objet ni texte.

Sous **Détails techniques**, l’administration trouve l’**Identifiant du message**, et **Copier** le place dans le presse-papiers. Il identifie cet e-mail précis sur tous les serveurs de messagerie. Communiquez-le à votre fournisseur de messagerie ou à celui du destinataire : il retrouvera l’e-mail dans ses journaux. C’est une longue suite de lettres et de chiffres, suivie du domaine de votre adresse d’expéditeur, par exemple `<01a2…@votre-domaine.fr>`. Dans les e-mails antérieurs à la version 3.12, il se termine par `@basic.invalid`.

### Configurer le compte expéditeur

1. Ouvrez **E-mail › Paramètres**. La section **Compte expéditeur** se trouve en haut de la page.
2. Sous **Identité du compte**, remplissez **Nom du compte** et **Nom de l’expéditeur**, c’est-à-dire le nom que verront les destinataires.
3. Sous **Courrier sortant (SMTP)**, reprenez les renseignements de votre fournisseur de messagerie pour **Hôte du serveur**, **Port**, **Sécurité de connexion** (TLS, STARTTLS ou NONE), **Nom d’utilisateur** et **Nouveau mot de passe**.
4. Choisissez **Enregistrer** au bas de chaque rubrique modifiée.
5. Sous **Vérification SMTP**, choisissez **Vérifier et activer SMTP**. En cas de succès, vous lirez « La vérification SMTP a réussi et ce compte est maintenant sélectionné. »
6. Sous **Envoyer un message test**, choisissez une adresse dans **E-mail du destinataire** puis **Envoyer le message test**.

Les adresses proposées sont celles des destinataires internes indiqués dans les coordonnées du propriétaire. Si la liste est vide, ajoutez-y d’abord une adresse (voir [Paramètres](website.md)). Par la suite, laissez **Nouveau mot de passe** vide pour garder le mot de passe enregistré.

### Conserver une copie dans le dossier des messages envoyés

1. Ouvrez **E-mail › Paramètres** et allez à la section **Courrier entrant**. Remplissez **Courrier entrant (IMAP)** comme pour l’envoi. Choisissez TLS pour **Sécurité de connexion** et 993 pour **Port** ; STARTTLS n’est pas pris en charge pour la lecture des e-mails, comme l’indique le texte sous **Sécurité de connexion**. Choisissez ensuite **Enregistrer**.
2. Sous **Vérifier IMAP et les dossiers**, choisissez **Vérifier IMAP**. Les dossiers de la boîte s’affichent alors. Cela ne prouve pas encore que les copies sont enregistrées : le service en arrière-plan doit utiliser le même PHP. Si une copie n’est pas enregistrée, la **Boîte d’envoi** en indique la raison.
3. Réglez **Copie des messages envoyés** sur **Enregistrer via IMAP**, puis sélectionnez le dossier dans **Dossier Envoyés (IMAP)**.
4. Choisissez **Enregistrer**.

Si votre fournisseur conserve déjà les copies, choisissez **Copie assurée par le fournisseur**. Avec **Aucune copie automatique**, rien n’est enregistré.

### Suspendre les envois

1. Ouvrez **E-mail › Paramètres**. Sous **Règles d’envoi et de réponse**, cochez **Suspendre l’envoi** et choisissez **Enregistrer**.
2. Pour reprendre les envois, décochez la case et enregistrez à nouveau.

Pendant la pause, les e-mails en attente restent dans la file.

### Limiter le nombre d’e-mails par heure

1. Ouvrez **E-mail › Paramètres** et allez à la section **Limite d’envoi**.
2. Saisissez un nombre entier dans **E-mails envoyés par heure** puis choisissez **Enregistrer**.

Tous les e-mails du site comptent, newsletters comprises. Une fois ce nombre atteint, les suivants attendent dans la **Boîte d’envoi** et partent plus tard. Votre fournisseur de messagerie fixe aussi une limite ; choisissez un nombre inférieur.

### Contrôler le domaine et les adresses bloquées

1. Ouvrez **E-mail › Distribution**.
2. Sous **Domaine d’envoi**, consultez le résultat pour SPF, DKIM, DMARC et MX (**Trouvé**, **Absent**, **À vérifier** ou **Non vérifié**). Après une modification chez votre fournisseur, choisissez **Vérifier à nouveau**.
3. Sous **Adresses bloquées**, sélectionnez une adresse puis **Lever le blocage** pour qu’elle puisse à nouveau recevoir du courrier.

Une adresse est bloquée lorsque deux e-mails différents qui lui étaient destinés reviennent en l’espace de 7 jours. L’e-mail suivant échoue, car l’adresse figure sur la liste de blocage. La liste n’affiche une adresse que tant qu’une personne l’utilise sur le site (compte, inscription en attente, client, abonné) ou que la **Boîte d’envoi** contient encore un e-mail pour elle. Sinon, l’entrée indique **Adresse effacée** et le blocage reste en vigueur. C’est le cas dès que la personne change d’adresse ou est supprimée définitivement. Il n’y a rien à nettoyer : après **Lever le blocage**, l’adresse peut de nouveau recevoir du courrier.

Si de nombreuses newsletters reviennent sans avoir pu être distribuées, leur envoi s’arrête. Un encadré propose **Reprendre l’envoi de la newsletter**. Avec une liste ancienne, une seule newsletter peut suffire. Nettoyez la liste avant de reprendre, voir [Newsletter](newsletter.md). Les e-mails de contact et du système continuent de partir.

### Que faire si le serveur de messagerie ne répond pas

Votre site attend quelques secondes la boîte indiquée sous **Courrier entrant (IMAP)**, puis poursuit son travail. Les e-mails partent quand même, car l’envoi passe par le serveur indiqué sous **Courrier sortant (SMTP)**. Les nouveaux essais se font sans vous :

- Les réponses et les e-mails revenus sont récupérés en une minute environ une fois que le serveur répond.
- Une copie destinée au dossier des messages envoyés attend. Sur la page de l’e-mail, la partie **Acheminement** affiche **Copie en attente** et le motif. L’essai suivant a lieu au bout d’une minute, les autres après des pauses de plus en plus longues, de six heures au maximum. Après trois jours, l’e-mail affiche **Copie non enregistrée**.

1. Choisissez **Vérifier IMAP**. Si le message indique que le serveur de messagerie ne répond pas, contrôlez **Hôte du serveur**, **Port** et **Sécurité de connexion**.
2. Si ces valeurs sont justes, demandez à votre fournisseur de messagerie s’il y a une panne.
3. Quand le serveur répond, ouvrez chaque e-mail marqué **Copie non enregistrée** et choisissez **Enregistrer à nouveau la copie**.

Le message peut aussi indiquer que le site ne peut ouvrir aucune boîte aux lettres sur ce serveur, car il y manque une fonction de PHP. Vos données d’accès ne sont alors pas en cause et les e-mails partent toujours. Ouvrez **Détails** dans le message, demandez à votre hébergeur ce qui y figure, puis choisissez à nouveau **Vérifier IMAP**.

## États et signification

| Pastille | Signification |
|---|---|
| En attente | L’e-mail attend dans la file. |
| En cours d’envoi | Le site transmet l’e-mail au serveur de messagerie. |
| Envoyé | Le serveur a accepté l’e-mail. Cela ne garantit pas son arrivée dans la boîte de réception. |
| Non envoyé | L’envoi a échoué. La page en indique la raison. En production, si le destinataire manque ou si le domaine est réservé, seul cet avis est bloqué. Corrigez le destinataire dans les coordonnées du propriétaire. |
| Non confirmé | On ignore si l’e-mail est parti. |
| Non distribuable | Le serveur du destinataire a renvoyé l’e-mail après coup. La page indique « Ce message est revenu comme non distribuable ». |
| Refusé | Le serveur du destinataire l’a refusé en application de ses règles. |
| Retardé | La distribution reste en attente. Une nouvelle tentative aura lieu automatiquement. |
| En pause | Les envois sont suspendus ou la limite est atteinte. |
| Annulé | L’envoi a été interrompu avant le départ de l’e-mail, qui ne partira plus. C’est le cas d’une notification en attente lorsque son commentaire est supprimé définitivement. |
| Mode test | Cette installation ne remet aucun e-mail aux destinataires. |
| Copie non enregistrée | L’e-mail est parti mais le classement dans les messages envoyés a échoué. |

Dans les paramètres, chaque connexion indique **Connexion vérifiée** ou **Non vérifiée** ainsi que **Mot de passe enregistré** ou **Aucun mot de passe enregistré**.

## Erreurs et solutions

- Après un changement de serveur, de port, de nom d’utilisateur ou de mot de passe, choisissez à nouveau **Vérifier et activer SMTP**.
- Si la vérification et l’envoi du test restent grisés, enregistrez d’abord vos modifications.
- Si vous voyez **Copie non enregistrée**, vérifiez IMAP et le dossier. Ouvrez ensuite l’e-mail et choisissez **Enregistrer à nouveau la copie**. Aucun nouvel e-mail ne part.
- Si quelqu’un a modifié le compte entre-temps, choisissez **Recharger la dernière version**. Votre brouillon reste disponible jusqu’au rechargement.

## Paramètres associés

Le nombre d’e-mails qui peuvent attendre dans la boîte d’envoi se règle sous **Paramètres › Protection des formulaires**. Les coordonnées du propriétaire dans les [Paramètres](website.md) fournissent le pied de page public des e-mails et les destinataires internes. Vous trouverez **Signatures par langue** dans la section **Compte expéditeur**. Pour les réponses aux demandes de contact, voir [Contact](contact.md). Pour les campagnes, voir [Newsletter](newsletter.md).

Retour au [sommaire du manuel](README.md).
