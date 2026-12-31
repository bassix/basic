---
{"title":"Usługa Docker Compose tylko do odczytu","slug":"usluga-compose","excerpt":"Lokalną dokumentację można obejrzeć w izolowanej usłudze.","imageAlt":"Usługa Docker Compose tylko do odczytu"}
---

Lokalną dokumentację można obejrzeć w izolowanej usłudze. Adres nasłuchiwania ogranicza dostęp do tego komputera; zawartość i konfiguracja są montowane tylko do odczytu. Przed uruchomieniem należy przygotować dwa pliki opisane w archiwum. Ten zwięzły przykład przedstawia Compose; do produkcji służy stos startera.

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

[Pobranie przykładu (.tar.gz)]({{document:compose-example}})

Prosimy skorzystać z naszego [formularza kontaktowego](/pl/kontakt).
