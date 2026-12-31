<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Api;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;

/**
 * Readiness of the backend (R-94-05): `status` requires a reachable database and a valid public origin; `queue` is `degraded` when the mail budget
 * is reached (R-95-18), a mail or media message has waited over five minutes or a queue read fails. This does not fail readiness.
 */
#[ApiResource(
    shortName: 'Health',
    operations: [
        new Get(
            uriTemplate: '/health',
            formats: ['json' => ['application/json']],
            paginationEnabled: false,
            provider: HealthProvider::class,
        ),
    ],
)]
final readonly class Health
{
    public const string OK = 'ok';

    public const string FAILED = 'failed';

    public const string DEGRADED = 'degraded';

    public function __construct(
        public string $status,
        public string $version,
        public string $commit,
        public string $database,
        public string $queue,
        public ?string $configurationError = null,
    ) {
    }
}
