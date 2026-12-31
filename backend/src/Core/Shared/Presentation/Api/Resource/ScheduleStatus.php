<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Shared\Presentation\Api\ScheduleStatusProvider;

/** Whether the jobs that run by time do run, for the system status of the administration (#3055). `/api/health` says nothing of it. */
#[ApiResource(shortName: 'ScheduleStatus', operations: [
    new Get(
        uriTemplate: '/admin/schedule',
        defaults: ['_action' => 'modules.read'],
        stateless: false,
        openapi: new Operation(responses: ['200' => new Response('Private, `no-store`.'), '401' => new Response('No valid staff session.'), '403' => new Response('Missing `modules.read`.')], summary: 'Tells whether the scheduled jobs run, and when they last did.'),
        normalizationContext: ['skip_null_values' => false],
        provider: ScheduleStatusProvider::class,
    ),
])]
final readonly class ScheduleStatus
{
    private const array JOB = ['type' => 'object', 'required' => ['name', 'every', 'lastRun', 'state'], 'properties' => [
        'name'    => ['type' => 'string', 'description' => 'The name of its class, as in the log.'],
        'every'   => ['type' => 'integer', 'description' => 'Seconds from one run to the next.'],
        'lastRun' => ['type' => ['string', 'null'], 'format' => 'date-time', 'description' => 'Null while no run of this job is known.'],
        'state'   => ['type' => 'string', 'enum' => ['ok', 'waiting', 'late', 'never', 'failed'], 'description' => '`waiting`: its first time has not come yet. `late`: it came before and has missed its time since. `never`: its first time has passed and it did not come. `failed`: its last run ended with an error.'],
    ]];

    /** @param list<array{name: string, every: int, lastRun: ?string, state: string}> $jobs */
    public function __construct(
        #[ApiProperty(description: 'Whether any job came in the last minutes, so the service for them runs.')]
        public bool $running,
        #[ApiProperty(openapiContext: ['type' => ['string', 'null'], 'format' => 'date-time', 'description' => 'The newest run of any job.'])]
        public ?string $lastRun,
        #[ApiProperty(openapiContext: ['type' => 'array', 'items' => self::JOB, 'description' => 'Every planned job with its own last run, the shortest rhythm first.'])]
        public array $jobs,
    ) {
    }
}
