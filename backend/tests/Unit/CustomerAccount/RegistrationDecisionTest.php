<?php

declare(strict_types=1);

namespace App\Tests\Unit\CustomerAccount;

use App\Core\CustomerAccount\Application\AddressStanding;
use App\Core\CustomerAccount\Application\Registration;
use App\Core\CustomerAccount\Application\RegistrationDecision;
use App\Core\CustomerAccount\Application\RegistrationStatus;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Identity\Application\Area\LinkRecord;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** The ordered decision table of overlapping states (#2512, design check; plan 31, R-31-53): the first row that holds wins. */
#[Group('critical')]
final class RegistrationDecisionTest extends TestCase
{
    /** @return iterable<string, array{?string, list<string>, string, string, ?string}> standing, registrations (newest first), row, mail, the one that goes on */
    public static function rows(): iterable
    {
        yield 'nothing' => [null, [], 'D7', 'account-confirm', null];

        yield 'guest' => ['guest', [], 'D7', 'account-confirm', null];

        yield 'guest with a pending one' => ['guest', ['pending'], 'D4', 'account-confirm', 'pending'];

        yield 'pending wins over the trash' => [null, ['trash', 'pending'], 'D4', 'account-confirm', 'pending'];

        yield 'pending wins over everything that ended' => [null, ['expired', 'trash', 'pending'], 'D4', 'account-confirm', 'pending'];

        yield 'the trash wins over a newer ended one' => [null, ['expired', 'trash'], 'D5', 'account-closed', null];

        yield 'the trash wins over an older ended one' => [null, ['trash', 'expired'], 'D5', 'account-closed', null];

        yield 'the trash wins over a pending one beyond its days' => [null, ['overdue', 'trash'], 'D5', 'account-closed', null];

        yield 'the newest ended one resumes' => [null, ['expired', 'expired-older'], 'D6', 'account-confirm', 'expired'];

        yield 'one beyond its days resumes, because it still holds the address' => [null, ['expired', 'overdue'], 'D6', 'account-confirm', 'overdue'];

        yield 'an active account wins over a pending one' => ['active', ['pending'], 'D3', 'account-exists', null];

        yield 'an invited account wins over the trash' => ['invited', ['trash'], 'D3i', 'account-invitation', null];

        yield 'a deactivated account wins over a pending one' => ['deactivated', ['pending'], 'D2', 'account-closed', null];

        yield 'a guest beside others gets no registration' => ['others+guest', [], 'D3o', 'account-closed', null];

        yield 'a guest beside others wins over a pending one' => ['others+guest', ['pending'], 'D3o', 'account-closed', null];

        yield 'a guest beside others wins over the trash of a registration' => ['others+guest', ['trash'], 'D3o', 'account-closed', null];

        yield 'a guest beside others wins over an ended one' => ['others+guest', ['expired'], 'D3o', 'account-closed', null];

        yield 'an active account beside others is an account' => ['others+active', ['pending'], 'D3', 'account-exists', null];

        yield 'registration never renews an invitation beside others' => ['others+invited', [], 'D3o', 'account-closed', null];

        yield 'a sole company contact cannot register' => ['company+guest', [], 'D3o', 'account-closed', null];

        yield 'a sole company invitation requires staff to resend' => ['company+invited', [], 'D3o', 'account-closed', null];

        yield 'a deactivated account beside others is deactivated' => ['others+deactivated', [], 'D2', 'account-closed', null];

        yield 'the trash of the customer wins over a guest beside others' => ['trash+others+guest', [], 'D1', 'account-closed', null];

        yield 'the trash of the customer wins over the state of the account' => ['trash+active', ['pending'], 'D1', 'account-closed', null];

        yield 'the trash of a guest wins over an ended one' => ['trash+guest', ['expired'], 'D1', 'account-closed', null];
    }

    /** @param list<string> $registrations */
    #[DataProvider('rows')]
    public function testTheFirstRowThatHoldsDecides(?string $standing, array $registrations, string $row, string $mail, ?string $continues): void
    {
        $decision = RegistrationDecision::of(null === $standing ? null : $this->standing($standing), array_map($this->registration(...), $registrations), new \DateTimeImmutable('2031-03-04 10:00:00'));

        self::assertSame([$row, $mail, $continues], [$decision->row, $decision->mail, $decision->continues?->firstName]);
        // A notice belongs to somebody, so that an erasure finds it; a confirmation belongs to its registration.
        self::assertSame('account-confirm' !== $mail, null !== $decision->ownerId);
        self::assertSame(match (true) {
            'D5' === $row                                                                                  => 'signup',
            null !== $standing && str_contains($standing, 'guest') && \in_array($row, ['D1', 'D3o'], true) => 'person',
            default                                                                                        => null,
        }, $decision->ownerKind);
        self::assertContains($decision->ownerId, [null, 'person', 'account', 'trash'], 'Never the id of the customer (R-31-124).');
    }

    /** R-31-96: the id of the mail names the registration and the generation, and is never the id of an invitation. */
    public function testAMailRecordNamesOneGenerationOfOneRegistration(): void
    {
        $id = '019b5c1e-7d2a-7f00-8abc-0123456789ab';
        $record = new LinkRecord($id, 999_999_999)->mailRecordId();
        self::assertSame(36, \strlen($record));
        self::assertEquals(new LinkRecord($id, 999_999_999), LinkRecord::fromMailRecordId($record));
        self::assertNotSame(new LinkRecord($id, 1)->mailRecordId(), new LinkRecord($id, 2)->mailRecordId());

        foreach ([$id, '', '.1', $record . '9', strtolower($record), substr($record, 0, 26), substr($record, 0, 27) . '0', substr($record, 0, 27) . "1\n"] as $other) {
            self::assertNull(LinkRecord::fromMailRecordId($other), $other);
        }
    }

    private function standing(string $state): AddressStanding
    {
        $trashed = str_starts_with($state, 'trash+');
        $alone = !str_contains($state, 'others+');
        $private = $alone && !str_contains($state, 'company+');
        $account = str_replace(['trash+', 'others+', 'company+'], '', $state);
        $ids = [new PersonId('person'), new CustomerId('customer')];

        return match ($account) {
            'guest'                            => new AddressStanding(...$ids, trashed: $trashed, alone: $alone, accountId: null, account: null, privateCustomer: $private),
            'invited', 'active', 'deactivated' => new AddressStanding(...$ids, trashed: $trashed, alone: $alone, accountId: 'account', account: $account, privateCustomer: $private),
            default                            => throw new \LogicException($state),
        };
    }

    private function registration(string $name): Registration
    {
        [$status, $since] = match ($name) {
            'pending'       => [RegistrationStatus::Pending, '2031-03-01 10:00:00'],
            'overdue'       => [RegistrationStatus::Pending, '2031-02-18 10:00:00'],
            'trash'         => [RegistrationStatus::Trash, '2031-02-10 10:00:00'],
            'expired'       => [RegistrationStatus::Expired, '2031-02-09 10:00:00'],
            'expired-older' => [RegistrationStatus::Expired, '2031-01-09 10:00:00'],
            default         => throw new \LogicException($name),
        };
        $at = new \DateTimeImmutable($since);

        return new Registration($name, 'rita@example.org', $name, null, 'en', $status, 1, null, null, $at, $at);
    }
}
