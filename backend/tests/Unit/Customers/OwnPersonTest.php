<?php

declare(strict_types=1);

namespace App\Tests\Unit\Customers;

use App\Core\Customers\Application\Person\HolderVersion;
use App\Core\Customers\Application\Person\PersonInput;
use App\Core\Customers\Domain\Person\Customer;
use App\Core\Customers\Domain\Person\CustomerKind;
use App\Core\Customers\Domain\Person\Person;
use App\Core\Customers\Domain\Person\PersonStatus;
use App\Core\Customers\Domain\Person\Source;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\SiteLanguages;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use PHPUnit\Framework\TestCase;

/**
 * What a customer may write about themselves and what their edit does to provenance (#2510; plan 31, R-31-05, R-31-70,
 * R-31-74, R-31-104).
 */
#[Group('critical')]
final class OwnPersonTest extends TestCase
{
    public function testAnOwnChangeTakesNameLanguageAndTheCompanyAndNeverTheAddress(): void
    {
        $input = new PersonInput(new SiteLanguages());
        self::assertSame([3, [], ['firstName' => 'Ada', 'lastName' => null, 'locale' => 'nl']], $input->forOwnChange(['version' => 3, 'firstName' => ' Ada ', 'lastName' => '', 'locale' => 'nl']));
        self::assertSame([3, ['kind' => CustomerKind::Company, 'companyName' => 'Example Ltd'], []], $input->forOwnChange(['version' => 3, 'customer' => ['kind' => 'company', 'companyName' => 'Example Ltd']]));

        foreach ([['version' => 3, 'email' => 'new@example.org'], ['version' => 3, 'firstName' => 'Ada', 'email' => 'new@example.org'], ['version' => 3], ['version' => 3, 'sharedAt' => null], ['version' => 3, 'phone' => '1'], ['version' => 3, 'companyName' => 'Example Ltd'], ['version' => 3, 'customer' => ['email' => 'new@example.org']], ['version' => 3, 'customer' => ['sharedAt' => null]]] as $body) {
            try {
                $input->forOwnChange($body);
                self::fail('Accepted: ' . json_encode($body, \JSON_THROW_ON_ERROR));
            } catch (Rejected $refused) {
                self::assertSame(Rejection::InvalidRequest, $refused->reason);
            }
        }
    }

    public function testAnOwnEditOfVisibleDataKeepsWhatWasNotSentAndMakesItTheCustomersOwn(): void
    {
        $now = new \DateTimeImmutable('2031-04-01 12:00:00');
        $shared = $this->person(Source::Staff, new \DateTimeImmutable('2031-03-02 09:00:00'));
        $changed = $shared->changedByHolder(['lastName' => null], $now);

        self::assertSame(['Ada', null], [$changed->firstName, $changed->lastName]);
        self::assertSame([Source::Customer, null, $now], [$changed->profileSource, $changed->sharedAt, $changed->updatedAt]);
        self::assertSame($shared->verifiedAt, $changed->verifiedAt);
        self::assertTrue($changed->visibleToHolder());
    }

    public function testAnOwnEditOfAHiddenNameReplacesAllOfItSoNothingHiddenBecomesVisible(): void
    {
        $hidden = $this->person(Source::Staff, null);
        self::assertFalse($hidden->visibleToHolder());
        $changed = $hidden->changedByHolder(['firstName' => 'Augusta'], new \DateTimeImmutable('2031-04-01 12:00:00'));

        self::assertSame(['Augusta', null, Source::Customer], [$changed->firstName, $changed->lastName, $changed->profileSource]);
    }

    /** The same rule for kind, company name and VAT id (R-31-131, R-31-133). */
    public function testAnOwnEditOfAHiddenCompanyReplacesAllOfItSoNothingHiddenBecomesVisible(): void
    {
        $at = new \DateTimeImmutable('2031-03-01 10:00:00');
        $hidden = new Customer('customer', CustomerKind::Company, 'Hidden Ltd', 'GB123456789', Source::Staff, null, 'id', PersonStatus::Active, null, 5, $at, $at);
        $private = ['kind' => CustomerKind::Person, 'companyName' => null, 'vatId' => null];

        self::assertSame($private, $hidden->seenByHolder());
        self::assertSame($hidden, $hidden->changedByHolder($private, $at), 'Without a difference in what they see nothing changes.');
        $changed = $hidden->changedByHolder(['kind' => CustomerKind::Company, 'companyName' => 'Own Ltd', 'vatId' => null], $at);
        self::assertSame(['Own Ltd', null, Source::Customer, 6], [$changed->companyName, $changed->vatId, $changed->source, $changed->revision]);
        self::assertSame('Hidden Ltd', $hidden->shared($at)->seenByHolder()['companyName']);
    }

    /** @param array{firstName?: ?string, lastName?: ?string, locale?: string} $fields */
    #[TestWith([[]])]
    #[TestWith([['firstName' => null, 'lastName' => null]])]
    #[TestWith([['locale' => 'en']])]
    public function testWithoutADifferenceInWhatTheCustomerSeesNothingChanges(array $fields): void
    {
        $hidden = $this->person(Source::Staff, null);

        self::assertSame($hidden, $hidden->changedByHolder($fields, new \DateTimeImmutable('2031-04-01 12:00:00')));
    }

    public function testTheLanguageAloneLeavesNameSourceAndSharingAsTheyAre(): void
    {
        $sharedAt = new \DateTimeImmutable('2031-03-02 09:00:00');

        foreach ([[Source::Staff, null], [Source::Staff, $sharedAt], [Source::Customer, null]] as [$source, $shared]) {
            $changed = $this->person($source, $shared)->changedByHolder(['locale' => 'pl'], new \DateTimeImmutable('2031-04-01 12:00:00'));
            self::assertSame(['Ada', 'Lovelace', 'pl', $source, $shared], [$changed->firstName, $changed->lastName, $changed->locale, $changed->profileSource, $changed->sharedAt]);
        }
    }

    public function testAConfirmedNewAddressIsProvenAndWithdrawsWhatWasShared(): void
    {
        $now = new \DateTimeImmutable('2031-04-01 12:00:00');
        $moved = $this->person(Source::Staff, new \DateTimeImmutable('2031-03-02 09:00:00'))->movedByHolder('ada.new@example.org', $now);

        self::assertSame(['ada.new@example.org', null, $now, $now], [$moved->email, $moved->sharedAt, $moved->verifiedAt, $moved->updatedAt]);
        self::assertSame(['Ada', Source::Staff], [$moved->firstName, $moved->profileSource]);
        self::assertFalse($moved->visibleToHolder(), 'What staff entered is hidden again until they share it anew (R-31-74).');
        self::assertTrue($this->person(Source::Customer, null)->movedByHolder('ada.new@example.org', $now)->visibleToHolder(), 'What the customer entered stays theirs.');
    }

    /**
     * The `version` a customer names (issue 2826): equal for equal sights, another one for another sight, and a number
     * every JSON client holds exactly. The two values are pinned, because the own details and the own address book
     * build their numbers here and a client keeps one between two requests.
     */
    public function testTheVersionOfTheHolderIsANumberOverWhatTheySeeAndNothingElse(): void
    {
        $sight = ['a@example.org', 'Ada', null, null, 'en'];

        self::assertSame(3003911391831861, HolderVersion::of($sight));
        self::assertSame(1395541612741307, HolderVersion::of([]));
        self::assertSame(HolderVersion::of($sight), HolderVersion::of(['a@example.org', 'Ada', null, null, 'en']));

        foreach ([['a@example.org', 'Ada', null, null, 'de'], ['a@example.org', null, 'Ada', null, 'en'], ['a@example.org', 'Ada', null, '', 'en'], ['a@example.org', 'Ada', null, null, 'en', null]] as $other) {
            self::assertNotSame(HolderVersion::of($sight), HolderVersion::of($other), json_encode($other, \JSON_THROW_ON_ERROR));
        }

        foreach ([$sight, [], [1], ['x' => str_repeat('y', 5000)]] as $any) {
            $version = HolderVersion::of($any);
            self::assertGreaterThanOrEqual(1, $version);
            self::assertLessThanOrEqual(2 ** 52, $version, 'Below 2^53, so no JSON client rounds it.');
        }
    }

    private function person(Source $source, ?\DateTimeImmutable $sharedAt): Person
    {
        $at = new \DateTimeImmutable('2031-03-01 10:00:00');

        return new Person('0193f5f0-0000-7000-8000-000000000001', '0193f5f0-0000-7000-8000-00000000c001', 'ada@example.org', 'Ada', 'Lovelace', 'en', $source, $sharedAt, $at, $at, $at);
    }
}
