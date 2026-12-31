<?php

declare(strict_types=1);

namespace App\Tests\Integration\Identity;

use App\Core\Customers\Infrastructure\Persistence\AddressBooks;
use App\Core\Identity\Application\AccountRecordSet;
use App\Core\Identity\Application\CloseOwnAccount;
use App\Core\Identity\Application\ExportOwnAccount;
use App\Core\Identity\Application\StaffAccess;
use App\Tests\Support\WithoutAccountRecordsKernel;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpKernel\KernelInterface;

final class OptionalAccountRecordsTest extends KernelTestCase
{
    public function testIdentityBootsWithoutAnAccountRecordsProvider(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        self::assertFalse($container->has(AddressBooks::class));
        self::assertInstanceOf(ExportOwnAccount::class, $container->get(ExportOwnAccount::class));
        self::assertInstanceOf(CloseOwnAccount::class, $container->get(CloseOwnAccount::class));
        self::assertInstanceOf(StaffAccess::class, $container->get(StaffAccess::class));
        $records = $container->get(AccountRecordSet::class);
        $records->erase('absent');
        self::assertSame([], $records->export('absent'));
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new WithoutAccountRecordsKernel('test', true);
    }
}
