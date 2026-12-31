---
{"title":"Un servicio Docker Compose de solo lectura","slug":"servicio-compose","excerpt":"Previsualice la documentación local en un servicio aislado.","imageAlt":"Un servicio Docker Compose de solo lectura"}
---

Previsualice la documentación local en un servicio aislado. La dirección de enlace limita el acceso a este equipo; los montajes de contenido y configuración son de solo lectura. Prepare los dos archivos descritos en el archivo comprimido antes del inicio. Este ejemplo compacto ilustra Compose; utilice la pila del starter en producción.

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

[Descargar el ejemplo (.tar.gz)]({{document:compose-example}})

Escríbanos a través de nuestro [formulario de contacto](/es/contacto).
