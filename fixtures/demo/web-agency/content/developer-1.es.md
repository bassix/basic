---
{"title":"Symfony y Angular: un contrato headless","slug":"contrato-headless","excerpt":"Separe los datos de la presentación.","imageAlt":"Symfony y Angular: un contrato headless"}
---

Separe los datos de la presentación. Este pequeño controlador Symfony devuelve JSON; el servicio Angular lo lee mediante un recurso tipado. Coloque el controlador en el espacio de nombres del proyecto y el servicio en su área API. Autorice expresamente esta ruta pública en la configuración de seguridad local. Es un fragmento didáctico, no un ejemplo de autenticación.

```php
<?php

declare(strict_types=1);

namespace App\Project\Presentation;

use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\Routing\Attribute\Route;

final class ExampleStatus
{
    #[Route('/api/example/status', methods: ['GET'])]
    public function __invoke(): JsonResponse
    {
        return new JsonResponse(['stage' => 'review', 'approved' => false]);
    }
}
```

```typescript
import { httpResource } from '@angular/common/http';
import { Injectable } from '@angular/core';

interface Status {
  readonly stage: string;
  readonly approved: boolean;
}

@Injectable({ providedIn: 'root' })
export class ExampleStatus {
  public readonly status = httpResource<Status>(() => '/api/example/status');
}
```

[Descargar el ejemplo (.tar.gz)]({{document:headless-example}})

Escríbanos a través de nuestro [formulario de contacto](/es/contacto).
