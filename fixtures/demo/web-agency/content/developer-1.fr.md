---
{"title":"Symfony et Angular : un contrat headless","slug":"contrat-headless","excerpt":"Séparez les données de la présentation.","imageAlt":"Symfony et Angular : un contrat headless"}
---

Séparez les données de la présentation. Ce petit contrôleur Symfony renvoie du JSON ; le service Angular le lit avec une ressource typée. Placez le contrôleur dans l’espace de noms du projet et le service dans sa couche API. Autorisez explicitement cette route publique dans votre configuration de sécurité locale. Cet extrait pédagogique ne présente pas l’authentification.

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

[Télécharger l’exemple (.tar.gz)]({{document:headless-example}})

Contactez-nous via notre [formulaire de contact](/fr/contact).
