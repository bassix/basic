<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Media\Infrastructure\MediaRecords;
use App\Core\Shared\Infrastructure\SystemClock;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Log\NullLogger;

/** Media records for a test's own storage directory; never the shared `var/media` of the container. */
final class StorageRecords
{
    public static function at(EntityManagerInterface $entities, string $storage): MediaRecords
    {
        return new MediaRecords($entities, $storage, new NullLogger(), new SystemClock(), new \App\Core\Media\Application\MediaWriteLock($storage));
    }
}
