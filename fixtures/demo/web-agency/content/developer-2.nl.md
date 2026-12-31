---
{"title":"Een Docker Compose-dienst met alleen-lezen toegang","slug":"compose-dienst","excerpt":"Bekijk lokale documentatie in een geïsoleerde dienst.","imageAlt":"Een Docker Compose-dienst met alleen-lezen toegang"}
---

Bekijk lokale documentatie in een geïsoleerde dienst. Het bindadres beperkt de toegang tot deze computer; inhoud en configuratie zijn alleen-lezen gekoppeld. Bereid de twee in het archief beschreven bestanden voor voordat u start. Dit compacte voorbeeld verduidelijkt Compose; gebruik de starterstack voor productie.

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

[Voorbeeld downloaden (.tar.gz)]({{document:compose-example}})

Schrijf ons via ons [contactformulier](/nl/contact).
