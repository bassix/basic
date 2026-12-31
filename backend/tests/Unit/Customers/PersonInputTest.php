<?php

declare(strict_types=1);

namespace App\Tests\Unit\Customers;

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

/** What staff may write on a customer (#2506, NEG-5) and what a staff edit does to provenance (R-31-74, R-31-104). */
#[Group('critical')]
final class PersonInputTest extends TestCase
{
    public function testACreateNormalizesTheAddressTrimsTextAndDefaultsTheLanguageToTheSite(): void
    {
        $values = new PersonInput(new SiteLanguages(['pl', 'de']))->forCreate(['companyName' => '  Świat Sp. z o.o. ', 'vatId' => 'pl 123-456.78 90', 'mainPerson' => ['email' => ' Jose@Example.ORG ', 'firstName' => '  José ', 'lastName' => '']]);
        self::assertSame(['kind' => CustomerKind::Company, 'companyName' => 'Świat Sp. z o.o.', 'vatId' => 'PL1234567890', 'mainPerson' => ['email' => 'jose@example.org', 'firstName' => 'José', 'lastName' => null, 'locale' => 'pl'], 'contacts' => []], $values);
        self::assertSame(['kind' => CustomerKind::Person, 'companyName' => null, 'vatId' => null, 'mainPerson' => ['email' => 'a@example.org', 'firstName' => null, 'lastName' => null, 'locale' => 'en'], 'contacts' => []], new PersonInput(new SiteLanguages([]))->forCreate(['mainPerson' => ['email' => 'a@example.org']]));
        self::assertNull(new PersonInput(new SiteLanguages())->forCreate(['kind' => 'company', 'companyName' => 'Example Ltd'])['mainPerson'], 'A company can come without a person.');
    }

    /** HTTP supplies an object. Internal callers may supply a field map. */
    public function testThePersonCanBeAnObjectOrAnArrayAndNothingElse(): void
    {
        $input = new PersonInput(new SiteLanguages());
        self::assertSame('a@example.org', $input->forCreate(['mainPerson' => (object) ['email' => 'a@example.org']])['mainPerson']['email'] ?? null);
        self::assertSame([1, [], ['email' => 'b@example.org']], $input->forChange(['version' => 1, 'mainPerson' => (object) ['email' => 'b@example.org']]));
        self::assertSame([1, ['companyName' => 'Example Ltd'], []], $input->forOwnChange(['version' => 1, 'customer' => (object) ['companyName' => 'Example Ltd']]));

        foreach ([null, 'a@example.org', ['a@example.org'], [], new \stdClass(), true] as $wrong) {
            foreach (['mainPerson' => $input->forChange(...), 'customer' => $input->forOwnChange(...)] as $member => $read) {
                self::assertSame([['field' => $member, 'code' => 'invalid']], $this->refused(static fn (): array => $read(['version' => 1, $member => $wrong])), $member . ' ' . json_encode($wrong, \JSON_THROW_ON_ERROR));
            }
        }

        foreach (['a@example.org', ['a@example.org'], true] as $wrong) {
            self::assertSame([['field' => 'mainPerson', 'code' => 'invalid']], $this->refused(static fn (): array => $input->forCreate(['mainPerson' => $wrong])));
        }
    }

    public function testAChangeKeepsAbsentFieldsAndClearsWithNull(): void
    {
        $input = new PersonInput(new SiteLanguages());
        self::assertSame([4, ['vatId' => null], ['lastName' => null, 'locale' => 'it']], $input->forChange(['version' => 4, 'vatId' => null, 'mainPerson' => ['lastName' => null, 'locale' => 'it']]));
        self::assertSame([4, ['kind' => CustomerKind::Person], []], $input->forChange(['version' => 4, 'kind' => 'person']));
        self::assertSame(7, PersonInput::version(['version' => 7]));
    }

    /**
     * Kind, company name and VAT id depend on each other (R-31-110, R-31-133).
     *
     * @param array<string, mixed> $sent
     * @param list<mixed>|string   $expected kind, company name and VAT id, or the refused field and its code
     */
    #[TestWith(['private', [], ['person', null, null]])]
    #[TestWith(['private', ['companyName' => null, 'vatId' => ''], ['person', null, null]])]
    #[TestWith(['private', ['companyName' => 'New Ltd'], ['company', 'New Ltd', null]])]
    #[TestWith(['private', ['kind' => 'company', 'companyName' => 'New Ltd', 'vatId' => 'GB123456789'], ['company', 'New Ltd', 'GB123456789']])]
    #[TestWith(['private', ['kind' => 'company'], 'companyName required'])]
    #[TestWith(['private', ['vatId' => 'GB123456789'], 'companyName required'])]
    #[TestWith(['private', ['kind' => 'person', 'companyName' => 'New Ltd'], 'companyName invalid'])]
    #[TestWith(['private', ['kind' => 'person', 'vatId' => 'GB123456789'], 'vatId invalid'])]
    #[TestWith(['company', ['kind' => 'person'], ['person', null, null]])]
    #[TestWith(['company', ['kind' => 'person', 'companyName' => null, 'vatId' => null], ['person', null, null]])]
    #[TestWith(['company', ['companyName' => 'New Ltd'], ['company', 'New Ltd', 'DE123456789']])]
    #[TestWith(['company', ['vatId' => null], ['company', 'Old Ltd', null]])]
    #[TestWith(['company', ['companyName' => null], 'companyName required'])]
    #[TestWith(['company', ['companyName' => ' '], 'companyName required'])]
    #[TestWith(['company', ['vatId' => 'DE12345678'], 'vatId vat_format'])]
    #[TestWith(['company', ['kind' => 'club'], 'kind invalid'])]
    #[TestWith(['company', ['kind' => null], 'kind invalid'])]
    public function testACompanyHasANameAndAPrivateCustomerHasNeitherNameNorVatId(string $before, array $sent, array|string $expected): void
    {
        $stored = 'company' === $before
            ? ['kind' => CustomerKind::Company, 'companyName' => 'Old Ltd', 'vatId' => 'DE123456789']
            : ['kind' => CustomerKind::Person, 'companyName' => null, 'vatId' => null];
        $after = static fn (): array => PersonInput::company($stored, new PersonInput(new SiteLanguages())->forChange(['version' => 1, 'mainPerson' => ['locale' => 'en']] + $sent)[1]);

        if (\is_string($expected)) {
            [$field, $code] = explode(' ', $expected);
            self::assertSame([['field' => $field, 'code' => $code]], $this->refused($after));
        } else {
            self::assertSame($expected, [$after()['kind']->value, $after()['companyName'], $after()['vatId']]);
        }
    }

    /**
     * @param array<array-key, mixed> $body      the main person
     * @param list<string>            $violation field and code, empty for a refused member
     */
    #[TestWith([['email' => 'a@example.org', 'status' => 'trash'], Rejection::InvalidRequest, []])]
    #[TestWith([['email' => 'a@example.org', 'revision' => 2], Rejection::InvalidRequest, []])]
    #[TestWith([['email' => 'a@example.org', 'profileSource' => 'customer'], Rejection::InvalidRequest, []])]
    #[TestWith([['email' => 'a@example.org', 'sharedAt' => null], Rejection::InvalidRequest, []])]
    #[TestWith([['email' => 'a@example.org', 'verifiedAt' => null], Rejection::InvalidRequest, []])]
    #[TestWith([['email' => 'a@example.org', 'source' => 'staff'], Rejection::InvalidRequest, []])]
    #[TestWith([['email' => 'a@example.org', 'version' => 1], Rejection::InvalidRequest, []])]
    #[TestWith([['email' => 'a@example.org', 0 => 'positional'], Rejection::InvalidRequest, []])]
    #[TestWith([[], Rejection::Validation, ['email', 'required']])]
    #[TestWith([['email' => ''], Rejection::Validation, ['email', 'required']])]
    #[TestWith([['email' => 7], Rejection::Validation, ['email', 'invalid']])]
    #[TestWith([['email' => "a@example.org\r\nBcc: b@example.org"], Rejection::Validation, ['email', 'invalid']])]
    #[TestWith([['email' => "a@example.org\n"], Rejection::Validation, ['email', 'invalid']])]
    #[TestWith([['email' => "a\u{200B}@example.org"], Rejection::Validation, ['email', 'invalid']])]
    #[TestWith([['email' => 'a@b@example.org'], Rejection::Validation, ['email', 'invalid']])]
    #[TestWith([['email' => 'a@example'], Rejection::Validation, ['email', 'invalid']])]
    #[TestWith([['email' => '"a"@example.org'], Rejection::Validation, ['email', 'invalid']])]
    #[TestWith([['email' => '"a\\b"@example.org'], Rejection::Validation, ['email', 'invalid']])]
    #[TestWith([['email' => 'a@example.org', 'firstName' => "A\tB"], Rejection::Validation, ['firstName', 'control']])]
    #[TestWith([['email' => 'a@example.org', 'lastName' => "A\u{2028}B"], Rejection::Validation, ['lastName', 'control']])]
    #[TestWith([['email' => 'a@example.org', 'lastName' => ['A']], Rejection::Validation, ['lastName', 'invalid']])]
    #[TestWith([['email' => 'a@example.org', 'firstName' => "\xC3\x28"], Rejection::Validation, ['firstName', 'invalid']])]
    #[TestWith([['email' => 'a@example.org', 'locale' => 'EN'], Rejection::Validation, ['locale', 'invalid']])]
    #[TestWith([['email' => 'a@example.org', 'locale' => null], Rejection::Validation, ['locale', 'invalid']])]
    #[TestWith([['email' => 'a@example.org', 'phone' => '+44 20 7946 0000'], Rejection::InvalidRequest, []])]
    public function testARefusedPersonNamesItsReason(array $body, Rejection $reason, array $violation): void
    {
        try {
            new PersonInput(new SiteLanguages())->forCreate(['mainPerson' => $body]);
            self::fail('The body must be refused.');
        } catch (Rejected $refusal) {
            self::assertSame($reason, $refusal->reason);
            self::assertSame([] === $violation ? [] : [['field' => $violation[0], 'code' => $violation[1]]], $refusal->violations);
        }
    }

    /** @param array<array-key, mixed> $body */
    #[TestWith([['status' => 'trash']])]
    #[TestWith([['revision' => 2]])]
    #[TestWith([['source' => 'customer']])]
    #[TestWith([['sharedAt' => null]])]
    #[TestWith([['mainPersonId' => 'x']])]
    #[TestWith([['version' => 1]])]
    #[TestWith([['email' => 'a@example.org']])]
    #[TestWith([['phone' => '1']])]
    #[TestWith([[0 => 'positional']])]
    public function testACustomerTakesNoOtherMember(array $body): void
    {
        $this->expectExceptionObject(new Rejected(Rejection::InvalidRequest));
        new PersonInput(new SiteLanguages())->forCreate($body + ['mainPerson' => ['email' => 'a@example.org']]);
    }

    public function testAPrivateCustomerNeedsAPerson(): void
    {
        foreach ([[], ['kind' => 'person'], ['mainPerson' => null]] as $body) {
            self::assertSame([['field' => 'email', 'code' => 'required']], $this->refused(static fn (): array => new PersonInput(new SiteLanguages())->forCreate($body)));
        }
    }

    public function testTheLimitsAreInclusiveAndEveryViolationIsReportedAtOnce(): void
    {
        $input = new PersonInput(new SiteLanguages());
        $values = $input->forCreate(['companyName' => str_repeat('é', 100), 'mainPerson' => ['email' => 'a@example.org', 'firstName' => str_repeat('é', 100)]]);
        self::assertSame([100, 100], [mb_strlen((string) $values['companyName']), mb_strlen((string) ($values['mainPerson']['firstName'] ?? null))]);
        self::assertSame([
            ['field' => 'version', 'code' => 'invalid'],
            ['field' => 'companyName', 'code' => 'too_long'],
            ['field' => 'vatId', 'code' => 'vat_format'],
            ['field' => 'email', 'code' => 'invalid'],
            ['field' => 'firstName', 'code' => 'too_long'],
        ], $this->refused(static fn (): array => $input->forChange([
            'version' => 0, 'companyName' => str_repeat('é', 101), 'vatId' => 'DE1', 'mainPerson' => ['email' => str_repeat('a', 250) . '@example.org', 'firstName' => str_repeat('é', 101)],
        ])));

        foreach ([['version' => 1], ['version' => 1, 'id' => 'x'], ['companyName' => 'A', 'model' => 'person'], ['version' => 1, 'mainPerson' => ['id' => 'x']]] as $body) {
            try {
                $input->forChange($body);
                self::fail('A change needs a known field and only known members.');
            } catch (Rejected $refusal) {
                self::assertSame(Rejection::InvalidRequest, $refusal->reason);
            }
        }

        foreach ([[], ['version' => '1'], ['version' => 1.0], ['version' => 1, 'notify' => true]] as $body) {
            try {
                PersonInput::version($body);
                self::fail('Only the integer version is a body of trash, restore and delete.');
            } catch (Rejected $refusal) {
                self::assertContains($refusal->reason, [Rejection::Validation, Rejection::InvalidRequest]);
            }
        }
    }

    public function testAStaffEditMarksPersonFieldsAsStaffEnteredAndANewAddressAsUnproven(): void
    {
        $at = new \DateTimeImmutable('2031-03-01 10:00:00');
        $later = $at->modify('+1 hour');
        $person = new Person('id', 'customer', 'a@example.org', 'Ada', null, 'en', Source::Customer, $at, $at, $at, $at);

        self::assertSame($person, $person->changedByStaff('a@example.org', ['firstName' => 'Ada', 'locale' => 'en'], $later), 'No difference, no new revision.');

        $named = $person->changedByStaff(null, ['lastName' => 'Lovelace'], $later);
        self::assertSame([Source::Staff, null, $at, $later], [$named->profileSource, $named->sharedAt, $named->verifiedAt, $named->updatedAt]);

        $moved = $person->changedByStaff('b@example.org', [], $later);
        self::assertSame([Source::Customer, null, null], [$moved->profileSource, $moved->sharedAt, $moved->verifiedAt]);
        self::assertSame('Ada', $moved->firstName);
    }

    public function testEveryChangeOfACustomerIsOneRevision(): void
    {
        $at = new \DateTimeImmutable('2031-03-01 10:00:00');
        $later = $at->modify('+1 hour');
        $company = ['kind' => CustomerKind::Company, 'companyName' => 'Example Ltd', 'vatId' => null];
        $customer = new Customer('customer', CustomerKind::Company, 'Example Ltd', null, Source::Customer, null, 'id', PersonStatus::Active, null, 3, $at, $at);

        self::assertSame($customer, $customer->changedByStaff($company, $later), 'No difference, no new revision.');
        $changed = $customer->changedByStaff(['vatId' => 'GB123456789'] + $company, $later);
        self::assertSame([Source::Staff, null, 4, $later, false], [$changed->source, $changed->sharedAt, $changed->revision, $changed->updatedAt, $changed->visibleToHolder()]);
        self::assertSame([Source::Staff, $later, 5, true], [$changed->shared($later)->source, $changed->shared($later)->sharedAt, $changed->shared($later)->revision, $changed->shared($later)->visibleToHolder()]);
        self::assertSame([4, $later], [$customer->touched($later)->revision, $customer->touched($later)->updatedAt]);

        $trashed = $changed->shared($at)->trashed($later);
        self::assertSame([PersonStatus::Trash, $later, 6, $at], [$trashed->status, $trashed->trashedAt, $trashed->revision, $trashed->sharedAt]);
        $restored = $trashed->restored($later);
        self::assertSame([PersonStatus::Active, null, 7], [$restored->status, $restored->trashedAt, $restored->revision]);
    }

    /** @param \Closure(): mixed $read */
    private function refused(\Closure $read): mixed
    {
        try {
            $read();
        } catch (Rejected $refusal) {
            return $refusal->violations;
        }
        self::fail('The body must be refused.');
    }
}
