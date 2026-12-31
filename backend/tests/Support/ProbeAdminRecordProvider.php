<?php

declare(strict_types=1);

namespace App\Tests\Support;

use ApiPlatform\Metadata\CollectionOperationInterface;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Tests\Support\Api\ProbeAdminRecord;

/**
 * Spy provider of ProbeAdminRecord: counts its calls (static, because the test client reboots the kernel between
 * requests) and answers with the canary record.
 *
 * @implements ProviderInterface<ProbeAdminRecord>
 */
final class ProbeAdminRecordProvider implements ProviderInterface
{
    public static int $calls = 0;

    /** @return ProbeAdminRecord|list<ProbeAdminRecord> */
    public function provide(Operation $operation, array $uriVariables = [], array $context = []): ProbeAdminRecord|array
    {
        ++self::$calls;
        $record = new ProbeAdminRecord(\is_string($uriVariables['id'] ?? null) ? $uriVariables['id'] : 'one');

        return $operation instanceof CollectionOperationInterface ? [$record] : $record;
    }
}
