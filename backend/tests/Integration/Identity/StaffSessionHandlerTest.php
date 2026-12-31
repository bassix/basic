<?php

declare(strict_types=1);

namespace App\Tests\Integration\Identity;

use App\Core\Identity\Infrastructure\Session\StaffSessionHandler;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/**
 * R-95-30: two requests of one session in two processes, interleaved. A request that read the session before a logout
 * (or a revocation) destroyed it must not bring the row back with its late write.
 */
#[Group('critical')]
final class StaffSessionHandlerTest extends KernelTestCase
{
    private const string ID = 'f3c2a1b0e9d8c7b6a5f4e3d2c1b0a9f8';

    public function testALateWriteOfARequestThatStartedBeforeTheLogoutRestoresNothing(): void
    {
        [$request, $logout] = [$this->handler(), $this->handler()];
        $request->write(self::ID, 'token-at-login');

        self::assertSame('token-at-login', $this->open($request)->read(self::ID));
        $this->open($logout)->read(self::ID);
        $logout->destroy(self::ID);
        $request->write(self::ID, 'token-with-new-metadata');

        self::assertSame(0, $this->rows(), 'The destroyed session stays destroyed.');
    }

    public function testASessionThatStillExistsIsUpdatedAndANewOneIsInserted(): void
    {
        $handler = $this->open($this->handler());
        $handler->write(self::ID, 'first');
        $this->open($handler)->read(self::ID);
        $handler->write(self::ID, 'second');

        self::assertSame('second', $this->open($this->handler())->read(self::ID));
        self::assertSame(1, $this->rows());
    }

    /** A second handler instance stands for a second PHP process: only the database is shared. */
    private function handler(): StaffSessionHandler
    {
        self::bootKernel();
        $pdo = self::getContainer()->get(Connection::class)->getNativeConnection();
        self::assertInstanceOf(\PDO::class, $pdo);

        return $this->open(new StaffSessionHandler($pdo, 43200));
    }

    private function open(StaffSessionHandler $handler): StaffSessionHandler
    {
        $handler->open('', 'bx_session');

        return $handler;
    }

    private function rows(): int
    {
        return (int) self::getContainer()->get(Connection::class)->fetchOne('SELECT COUNT(*) FROM app_session WHERE sess_id = ?', [self::ID]);
    }
}
