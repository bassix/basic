---
{"title":"Symfony i Angular: kontrakt headless","slug":"kontrakt-headless","excerpt":"Prosimy oddzielić dane od prezentacji.","imageAlt":"Symfony i Angular: kontrakt headless"}
---

Prosimy oddzielić dane od prezentacji. Ten niewielki kontroler Symfony zwraca JSON, a usługa Angular odczytuje go za pomocą typowanego zasobu. Kontroler należy umieścić w przestrzeni nazw projektu, a usługę w jego warstwie API. Publiczną trasę przykładową należy jawnie dopuścić w lokalnej konfiguracji bezpieczeństwa. To fragment dydaktyczny, a nie przykład uwierzytelniania.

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

[Pobranie przykładu (.tar.gz)]({{document:headless-example}})

Prosimy skorzystać z naszego [formularza kontaktowego](/pl/kontakt).
