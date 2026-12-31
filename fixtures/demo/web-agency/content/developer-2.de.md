---
{"title":"Ein schreibgeschützter Docker-Compose-Dienst","slug":"compose-dienst","excerpt":"Zeigen Sie lokale Dokumentation in einem isolierten Dienst an.","imageAlt":"Ein schreibgeschützter Docker-Compose-Dienst"}
---

Zeigen Sie lokale Dokumentation in einem isolierten Dienst an. Die Bind-Adresse begrenzt den Zugriff auf diesen Rechner; Inhalts- und Konfigurationseinbindungen sind schreibgeschützt. Bereiten Sie die beiden im Archiv beschriebenen Dateien vor dem Start vor. Dieses kompakte Beispiel erläutert Compose; verwenden Sie für die Produktion den Starter-Stack.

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

[Beispiel herunterladen (.tar.gz)]({{document:compose-example}})

Schreiben Sie uns über unser [Kontaktformular](/de/kontakt).
