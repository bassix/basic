---
{"title": "Une répétition générale avant la mise en ligne", "slug": "une-repetition-generale-avant-la-mise-en-ligne", "excerpt": "La mise en ligne d’un site peut se répéter sur un serveur que l’on jette ensuite. Notre répétition avant la version 3.9 a révélé des défauts qui, sinon, ne seraient apparus qu’une fois le site en service.", "imageAlt": "Un petit ordinateur gris tout simple, seul sur une table blanche. Un unique câble réseau orange y est branché et de grandes baies de serveurs apparaissent floues à l’arrière-plan."}
---
Quand un site est mis en ligne pour la première fois, ce qui coince se trouve le plus souvent là où personne n’avait pensé à regarder. Avant la sortie de la version 3.9, nous avons donc suivi tout le parcours là où une panne ne coûte rien : sur un serveur que l’on jette ensuite.

## Un serveur jetable

Le serveur d’essai est une machine virtuelle : un ordinateur qui n’existe que comme programme sur une machine sous Linux et que l’on peut ramener à un état enregistré. Vous y mettez votre site en ligne comme sur un serveur loué, puis vous provoquez volontairement ce qui arrive un jour ou l’autre à un site, d’une mise à jour défectueuse à la perte du serveur entier. Chaque étape est décrite dans le guide `docs/setup/trial-server.md`, en anglais, fourni avec basic.

## Ce que notre répétition a révélé

Nous avions une sauvegarde, mais impossible de la restaurer. Docker, le logiciel qui fait tourner le site sur le serveur, écrit désormais en minuscules un message que basic attendait avec une majuscule. La restauration aurait échoué ainsi sur tout serveur équipé de cette version de Docker. La version 3.9 accepte les deux formes.

Quand nous avons envoyé une demande de contact à titre d’essai, la notification est partie vers une adresse fictive, tirée des données de départ de tout nouveau site. Un vrai fournisseur de messagerie aurait refusé le message et personne n’aurait été averti de la demande. Les guides font donc désormais de la saisie de vos propres adresses une étape à part, avant le premier visiteur.

## Combien de temps cela prend

Une fois le serveur préparé, la première mise en ligne du site a pris 3 minutes et 40 secondes, une mise à jour ordinaire environ une minute et demie. Quand le serveur a été perdu, il s’est écoulé un peu moins de dix minutes entre un serveur de remplacement vide et la première page de l’ancien site, avec des commandes préparées à l’avance.
