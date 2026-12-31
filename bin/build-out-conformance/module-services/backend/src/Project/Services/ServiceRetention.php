<?php

declare(strict_types=1);

namespace App\Project\Services;

use App\Core\Shared\Application\ProjectRetention;
use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;

/** In-memory support records for the conformance example. A real module queries its own storage. */
#[AutoconfigureTag('app.project_service', ['module' => 'project_services', 'provider' => 'support.example.org', 'personal_data' => true])]
final class ServiceRetention implements ProjectRetention
{
    /** @var list<string> */
    public array $records = [];

    public function hasStoredData(string $module): bool
    {
        return 'project_services' === $module && [] !== $this->records;
    }
}
