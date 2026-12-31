---
{"title":"A read-only Docker Compose service","slug":"compose-service","excerpt":"Preview local documentation in an isolated service.","imageAlt":"A read-only Docker Compose service"}
---

Preview local documentation in an isolated service. The bind address limits access to this computer; the content and configuration mounts are read-only. Prepare the two files described in the archive before starting it. This compact example illustrates Compose; use the starter stack for production.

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

[Download example (.tar.gz)]({{document:compose-example}})

Write to us through our [contact form](/en/contact).
