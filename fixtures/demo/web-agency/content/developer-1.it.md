---
{"title":"Symfony e Angular: un contratto headless","slug":"contratto-headless","excerpt":"Separi i dati dalla presentazione.","imageAlt":"Symfony e Angular: un contratto headless"}
---

Separi i dati dalla presentazione. Questo piccolo controller Symfony restituisce JSON; il servizio Angular lo legge tramite una risorsa tipizzata. Collochi il controller nello spazio dei nomi del progetto e il servizio nella relativa area API. Autorizzi esplicitamente questa rotta pubblica nella configurazione di sicurezza locale. È un frammento didattico, non un esempio di autenticazione.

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

[Scaricare l’esempio (.tar.gz)]({{document:headless-example}})

Ci scriva tramite il nostro [modulo di contatto](/it/contatti).
