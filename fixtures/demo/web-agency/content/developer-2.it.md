---
{"title":"Un servizio Docker Compose in sola lettura","slug":"servizio-compose","excerpt":"Visualizzi la documentazione locale in un servizio isolato.","imageAlt":"Un servizio Docker Compose in sola lettura"}
---

Visualizzi la documentazione locale in un servizio isolato. L’indirizzo di ascolto limita l’accesso a questo computer; i montaggi dei contenuti e della configurazione sono in sola lettura. Prepari i due file descritti nell’archivio prima dell’avvio. Questo esempio compatto illustra Compose; utilizzi lo stack dello starter in produzione.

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

[Scaricare l’esempio (.tar.gz)]({{document:compose-example}})

Ci scriva tramite il nostro [modulo di contatto](/it/contatti).
