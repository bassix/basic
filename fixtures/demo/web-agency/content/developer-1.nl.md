---
{"title":"Symfony en Angular: één headless-contract","slug":"headless-contract","excerpt":"Scheid gegevens van presentatie.","imageAlt":"Symfony en Angular: één headless-contract"}
---

Scheid gegevens van presentatie. Deze kleine Symfony-controller geeft JSON terug; de Angular-dienst leest dit met een getypeerde resource. Plaats de controller in de projectnaamruimte en de dienst in het API-gedeelte van het project. Sta deze openbare voorbeeldroute uitdrukkelijk toe in uw lokale beveiligingsconfiguratie. Dit is een lesfragment, geen authenticatievoorbeeld.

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

[Voorbeeld downloaden (.tar.gz)]({{document:headless-example}})

Schrijf ons via ons [contactformulier](/nl/contact).
