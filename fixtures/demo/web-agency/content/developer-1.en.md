---
{"title":"Symfony and Angular: one headless contract","slug":"headless-contract","excerpt":"Keep data and presentation separate.","imageAlt":"Symfony and Angular: one headless contract"}
---

Keep data and presentation separate. This small Symfony controller returns JSON; the Angular service reads it with a typed resource. Add the controller under the project namespace and the service to the project API area. Enable the public example route explicitly in your local security configuration. This is a teaching fragment, not an authentication example.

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

[Download example (.tar.gz)]({{document:headless-example}})

Write to us through our [contact form](/en/contact).
