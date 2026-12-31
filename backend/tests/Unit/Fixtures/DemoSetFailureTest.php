<?php

declare(strict_types=1);

namespace App\Tests\Unit\Fixtures;

use App\Core\Fixtures\DemoSetFailure;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Doctrine\DBAL\Driver\PDO\Exception as PdoException;
use Doctrine\DBAL\Exception\LockWaitTimeoutException;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Lock\Exception\LockAcquiringException;

#[Group('critical')]
final class DemoSetFailureTest extends TestCase
{
    public function testABusyDatabaseUnderTheRejectionIsNamedWithoutTheTextOfTheException(): void
    {
        $busy = new LockWaitTimeoutException(PdoException::new(new \PDOException('SQLSTATE[HY000]: General error: 5 database is locked /secret/path.sqlite')), null);
        $cause = DemoSetFailure::cause(new Rejected(Rejection::StoreUnavailable, retryAfter: 1, previous: $busy));

        self::assertNotNull($cause);
        self::assertStringContainsString('the database was busy', $cause);
        self::assertStringNotContainsString('secret', $cause);
        self::assertStringNotContainsString('SQLSTATE', $cause);
    }

    public function testALockFailureIsNamedAndAnUnknownFailureIsNot(): void
    {
        self::assertStringContainsString('a lock of the application', (string) DemoSetFailure::cause(new Rejected(Rejection::StoreUnavailable, previous: new LockAcquiringException('x'))));
        self::assertNull(DemoSetFailure::cause(new \RuntimeException('Media with the key x exists and does not belong to this set; nothing was changed.')));
        self::assertNull(DemoSetFailure::cause(new Rejected(Rejection::StoreUnavailable)));
    }
}
