---
{"title":"Un service Docker Compose en lecture seule","slug":"service-compose","excerpt":"Prévisualisez la documentation locale dans un service isolé.","imageAlt":"Un service Docker Compose en lecture seule"}
---

Prévisualisez la documentation locale dans un service isolé. L’adresse d’écoute limite l’accès à cet ordinateur ; les montages du contenu et de la configuration sont en lecture seule. Préparez les deux fichiers décrits dans l’archive avant le démarrage. Cet exemple compact illustre Compose ; utilisez la pile du starter en production.

```yaml
services:
  docs:
    image: nginx:stable-alpine@sha256:47928bf67eb62a1863cb08d9ecb52d3e704304ba614eaee17884204677702951
    ports:
      - '127.0.0.1:8080:8080'
    volumes:
      - ./default.conf:/etc/nginx/conf.d/default.conf:ro
      - ./index.html:/usr/share/nginx/html/index.html:ro
    read_only: true
    tmpfs:
      - /var/cache/nginx
      - /var/run
    security_opt:
      - no-new-privileges:true
```

```bash
docker compose up
# After the preview:
docker compose down
```

[Télécharger l’exemple (.tar.gz)]({{document:compose-example}})

Contactez-nous via notre [formulaire de contact](/fr/contact).
