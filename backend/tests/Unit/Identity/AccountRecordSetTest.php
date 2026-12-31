<?php

declare(strict_types=1);

namespace App\Tests\Unit\Identity;

use App\Core\Identity\Application\AccountRecords;
use App\Core\Identity\Application\AccountRecordSet;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\DependencyInjection\ServiceLocator;

#[Group('critical')]
final class AccountRecordSetTest extends TestCase
{
    public function testBuildOutDataFollowsTheCustomerSection(): void
    {
        $customers = self::createStub(AccountRecords::class);
        $customers->method('export')->willReturn(['customer' => ['addresses' => []]]);
        $memberships = self::createStub(AccountRecords::class);
        $memberships->method('export')->willReturn(['membership' => 'active']);

        $records = new AccountRecordSet(new ServiceLocator(['customers' => static fn (): AccountRecords => $customers, 'memberships' => static fn (): AccountRecords => $memberships]));
        self::assertSame(['customer' => ['addresses' => []], 'membership' => 'active'], $records->export('owner'));
    }

    public function testEveryProviderReceivesTheSameAccountEvenWhenOneHasNoExport(): void
    {
        $data = ['customer' => ['addresses' => []]];
        $first = $this->createMock(AccountRecords::class);
        $second = $this->createMock(AccountRecords::class);
        $first->expects(self::once())->method('export')->with('owner')->willReturn($data);
        $second->expects(self::once())->method('export')->with('owner')->willReturn([]);

        foreach ([$first, $second] as $provider) {
            $provider->expects(self::once())->method('erase')->with('owner');
        }
        $records = new AccountRecordSet(new ServiceLocator(['first' => static fn (): AccountRecords => $first, 'second' => static fn (): AccountRecords => $second]));
        self::assertSame($data, $records->export('owner'));
        $records->erase('owner');
    }
}
