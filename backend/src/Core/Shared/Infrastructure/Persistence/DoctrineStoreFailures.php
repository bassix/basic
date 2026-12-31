<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Persistence;

use App\Core\Shared\Application\StoreFailures;
use Doctrine\DBAL\Driver\Exception as DriverException;
use Doctrine\DBAL\Exception as DbalException;

final readonly class DoctrineStoreFailures implements StoreFailures
{
    public function recognises(\Exception $error): bool
    {
        return $error instanceof DbalException || $error instanceof DriverException;
    }
}
