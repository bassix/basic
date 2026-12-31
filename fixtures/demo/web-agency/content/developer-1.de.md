---
{"title":"Symfony und Angular: ein Headless-Vertrag","slug":"headless-vertrag","excerpt":"Trennen Sie Daten und Darstellung.","imageAlt":"Symfony und Angular: ein Headless-Vertrag"}
---

Trennen Sie Daten und Darstellung. Dieser kleine Symfony-Controller liefert JSON; der Angular-Dienst liest es mit einer typisierten Ressource. Legen Sie den Controller im Projekt-Namensraum und den Dienst im API-Bereich des Projekts ab. Geben Sie die öffentliche Beispielroute ausdrücklich in Ihrer lokalen Sicherheitskonfiguration frei. Dies ist ein Lehrbeispiel, kein Authentifizierungsbeispiel.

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

[Beispiel herunterladen (.tar.gz)]({{document:headless-example}})

Schreiben Sie uns über unser [Kontaktformular](/de/kontakt).
