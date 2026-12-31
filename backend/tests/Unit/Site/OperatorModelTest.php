<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Shared\Application\Rejected;
use App\Core\Site\Application\AdministerOperator;
use App\Core\Site\Application\OperatorRecord;
use App\Core\Site\Application\OperatorRules;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\Operator;
use App\Core\Site\Domain\OperatorAddress;
use App\Core\Site\Domain\OperatorContact;
use App\Core\Site\Domain\OperatorDeveloper;
use App\Core\Site\Domain\OperatorDraft;
use App\Core\Site\Domain\OperatorInvalid;
use App\Core\Site\Domain\OperatorPeople;
use App\Core\Site\Domain\OperatorPerson;
use App\Core\Site\Domain\OperatorRouting;
use App\Tests\Support\CanaryOperator;
use App\Tests\Support\OperatorEdit;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** The operator is closed (ARCH-03): no writer can introduce an unsupported offering or legal form, a missing person or a malformed address. */
#[Group('critical')]
final class OperatorModelTest extends TestCase
{
    public function testTheOperatorHasNoPublicWritableProperty(): void
    {
        foreach (Operator::FIELDS as $field) {
            self::assertTrue(new \ReflectionProperty(Operator::class, $field)->isPrivateSet(), $field . ' is written only by the model.');
        }
    }

    public function testTheReviewProbeAnUnsupportedOperatorCannotBeBuilt(): void
    {
        $this->expectException(OperatorInvalid::class);
        self::build(offering: 'agency');
    }

    #[DataProvider('invalidBuilds')]
    public function testTheConstructorRefusesWhatTheMatrixAndTheValueObjectsRefuse(string $field, \Closure $build): void
    {
        try {
            $build();
            self::fail('The operator was built.');
        } catch (OperatorInvalid $invalid) {
            self::assertContains($field, array_column($invalid->violations, 'field'));
            self::assertStringNotContainsString('canary', $invalid->getMessage(), 'No value in the message.');
        }
    }

    /** @return iterable<string, array{string, \Closure}> */
    public static function invalidBuilds(): iterable
    {
        yield 'unsupported legal form' => ['legalForm', fn (): Operator => self::build(legalForm: 'canary-llc')];

        yield 'unsupported offering' => ['offering', fn (): Operator => self::build(offering: 'canary-agency')];

        yield 'missing owner' => ['owner', fn (): Operator => self::build(owner: new OperatorPerson(''))];

        yield 'missing responsible person of an editorial offering' => ['responsiblePerson', fn (): Operator => self::build(offering: 'editorial')];

        yield 'missing register data of a GmbH' => ['registerCourt', fn (): Operator => self::build(register: null)];

        yield 'missing street' => ['street', fn (): Operator => self::build(address: new OperatorAddress('', '1', '41542', 'Dormagen', 'DE'))];

        yield 'malformed country code' => ['countryCode', fn (): OperatorAddress => new OperatorAddress('Meßweg', '7', '41542', 'Dormagen', 'ZZ')];

        yield 'lower-case country code' => ['countryCode', fn (): OperatorAddress => new OperatorAddress('Meßweg', '7', '41542', 'Dormagen', 'de')];

        yield 'control character in the street' => ['street', fn (): OperatorAddress => new OperatorAddress("Street\n", '1', '41542', 'Dormagen', 'DE')];

        yield 'too long city' => ['city', fn (): OperatorAddress => new OperatorAddress('Meßweg', '7', '41542', str_repeat('x', 256), 'DE')];

        yield 'owner held by the owner' => ['owner', fn (): OperatorPeople => new OperatorPeople(OperatorPerson::sameAsOwner(), [], new OperatorPerson('Contact'))];

        yield 'malformed person e-mail' => ['contactPerson', fn (): OperatorPerson => new OperatorPerson('Name', null, 'not an address')];

        yield 'malformed public e-mail' => ['publicEmail', fn (): OperatorContact => new OperatorContact('not an address', '+49 221 1')];

        yield 'http website' => ['website', fn (): OperatorContact => new OperatorContact('a@example.org', '+49 221 1', website: 'http://example.org')];

        yield 'http developer URL' => ['developerUrl', fn (): OperatorDeveloper => new OperatorDeveloper('Agency', url: 'http://agency.example.org')];

        yield 'invalid developer email' => ['developerEmail', fn (): OperatorDeveloper => new OperatorDeveloper('Agency', email: 'not an address')];

        yield 'long developer company' => ['developerCompany', fn (): OperatorDeveloper => new OperatorDeveloper(str_repeat('x', 256))];

        yield 'expanding developer company' => ['developerCompany', fn (): OperatorDeveloper => new OperatorDeveloper(str_repeat('q', 254) . "\u{0344}")];

        yield 'unknown developer country' => ['developerCountryCode', fn (): OperatorDeveloper => new OperatorDeveloper('Agency', countryCode: 'ZZ')];

        yield 'control character in developer phone' => ['developerPhone', fn (): OperatorDeveloper => new OperatorDeveloper('Agency', phone: "123\n456")];

        yield 'letters in developer phone' => ['developerPhone', fn (): OperatorDeveloper => new OperatorDeveloper(phone: '+49 30 ext. 1234')];

        yield 'short developer phone' => ['developerPhone', fn (): OperatorDeveloper => new OperatorDeveloper(phone: '123456')];

        yield 'long developer phone digits' => ['developerPhone', fn (): OperatorDeveloper => new OperatorDeveloper(phone: '1234567890123456')];

        yield 'long developer phone text' => ['developerPhone', fn (): OperatorDeveloper => new OperatorDeveloper(phone: '1234567' . str_repeat(' ', 58))];

        yield 'long developer street' => ['developerStreet', fn (): OperatorDeveloper => new OperatorDeveloper(street: str_repeat('x', 256))];

        yield 'long developer postal code' => ['developerPostalCode', fn (): OperatorDeveloper => new OperatorDeveloper(postalCode: str_repeat('x', 33))];

        yield 'long developer city' => ['developerCity', fn (): OperatorDeveloper => new OperatorDeveloper(city: str_repeat('x', 256))];

        yield 'header injection in a sender' => ['fromAddress', fn (): OperatorRouting => new OperatorRouting(['a@example.org'], ['a@example.org'], "a@example.org\nBcc: x@example.org", 'b@example.org', 'c@example.org')];

        yield 'malformed recipient' => ['contactRecipients.0', fn (): OperatorRouting => new OperatorRouting(['no address'], ['a@example.org'], 'a@example.org', 'b@example.org', 'c@example.org')];
    }

    public function testDeveloperCompanyIsComposedWhenTheCreditChanges(): void
    {
        $operator = self::build();
        $operator->changeDeveloper(OperatorEdit::policy(), new OperatorDeveloper("Cafe\u{0301}"));

        self::assertSame('Café', $operator->developerCompany);
    }

    public function testDeveloperMembersStayOptionalAndAcceptTheirLengthBoundaries(): void
    {
        $developer = new OperatorDeveloper(
            street: str_repeat('x', 255),
            postalCode: str_repeat('x', 32),
            city: str_repeat('x', 255),
            countryCode: 'DE',
            phone: '1 / 2 - (3).4+5 6 7',
            email: 'credit@example.org',
        );
        self::assertNull($developer->company);
        self::assertSame('1 / 2 - (3).4+5 6 7', $developer->phone);
        self::assertIsString($developer->street);
        self::assertSame(255, mb_strlen($developer->street));
        self::assertIsString($developer->postalCode);
        self::assertSame(32, mb_strlen($developer->postalCode));
        self::assertIsString($developer->city);
        self::assertSame(255, mb_strlen($developer->city));
    }

    public function testEveryOperationRefusesTheSameWayAndKeepsTheStateUntouched(): void
    {
        $operator = CanaryOperator::create(offering: 'company')->operator;
        $before = OperatorRecord::of($operator);
        $policy = OperatorEdit::policy();

        $refusals = [
            fn () => $operator->changeIdentity($policy, 'Name', null, 'canary-llc', 'company'),
            fn () => $operator->changeIdentity($policy, 'Name', null, 'gmbh', 'editorial'),
            fn () => $operator->changePeople($policy, new OperatorPeople(new OperatorPerson(''), [], new OperatorPerson('Contact'))),
            fn () => $operator->changeContact($policy, new OperatorContact('', '+49 221 1')),
            fn () => $operator->changeRouting($policy, new OperatorRouting([], ['a@example.org'], 'a@example.org', 'b@example.org', 'c@example.org')),
            fn () => $operator->changeAddress($policy, new OperatorAddress('', '1', '41542', 'Dormagen', 'DE')),
            fn () => $operator->changeDetails($policy, null, null, null, null, null, null, null, 'Host', 'DE'),
            fn () => $operator->changeDeveloper($policy, new OperatorDeveloper(phone: '123')),
        ];

        foreach ($refusals as $index => $refusal) {
            try {
                $refusal();
                self::fail('Operation ' . $index . ' was accepted.');
            } catch (OperatorInvalid) {
                self::assertSame($before, OperatorRecord::of($operator), 'Operation ' . $index . ' changed nothing.');
            }
        }
    }

    public function testAValidOperationChangesOnlyItsArea(): void
    {
        $operator = CanaryOperator::create()->operator;
        $before = OperatorRecord::of($operator);

        OperatorEdit::apply($operator, city: 'Potsdam');

        self::assertSame(array_replace($before, ['city' => 'Potsdam']), OperatorRecord::of($operator));
    }

    public function testTheAdminFormTheDraftAndTheConstructorShareOnePolicy(): void
    {
        $canary = CanaryOperator::create();
        $rules = OperatorEdit::policy();
        self::assertInstanceOf(OperatorRules::class, $rules);
        $record = OperatorRecord::of($canary->operator);
        $form = new AdministerOperator(new class() implements SiteRepository {
            public function operator(): ?Operator
            {
                return null;
            }

            public function settings(bool $fresh = false, bool $withPreferences = true): never
            {
                throw new \LogicException();
            }

            public function saveOperator(Operator $operator): void
            {
                throw new \LogicException('Nothing may be stored.');
            }

            public function saveSettings(\App\Core\Site\Domain\Settings $settings): void
            {
            }
        }, $rules);

        // The same invalid value is refused by the form with the same field the model names.
        foreach ([['legalForm', 'canary-llc'], ['offering', 'canary-agency'], ['owner', null], ['street', null]] as [$field, $value]) {
            try {
                $form->replace([$field => $value] + $record);
                self::fail($field . ' was accepted by the form.');
            } catch (Rejected $rejected) {
                self::assertContains($field, array_column($rejected->violations, 'field'));
            }
        }

        // A draft shows what is typed so far, lacks the duties, and is never stored.
        $draft = $form->draft(['street' => null, 'owner' => null] + $record);
        self::assertInstanceOf(OperatorDraft::class, $draft);
        self::assertTrue($draft->isDraft());
        self::assertSame('', $draft->street);
    }

    public function testADraftCannotReplaceAStoredOperator(): void
    {
        $stored = CanaryOperator::create()->operator;
        $draft = new OperatorDraft(
            OperatorEdit::policy(),
            legalName: 'Draft',
            legalForm: 'gmbh',
            offering: 'company',
            address: new OperatorAddress('', '', '', '', ''),
            people: new OperatorPeople(new OperatorPerson(''), [], new OperatorPerson('')),
            contact: new OperatorContact('', ''),
            routing: new OperatorRouting([], [], '', '', ''),
            hostingProvider: '',
            hostingCountry: '',
        );
        $this->expectException(\LogicException::class);
        $stored->replaceWith($draft);
    }

    private static function build(
        string $legalForm = 'gmbh',
        string $offering = 'company',
        ?OperatorPerson $owner = null,
        ?OperatorAddress $address = null,
        ?OperatorPerson $responsible = null,
        ?string $register = 'HRB 1',
    ): Operator {
        return new Operator(
            OperatorEdit::policy(),
            legalName: 'Studio GmbH',
            legalForm: $legalForm,
            offering: $offering,
            address: $address ?? new OperatorAddress('Meßweg', '7', '41542', 'Dormagen', 'DE'),
            people: new OperatorPeople($owner ?? new OperatorPerson('Alex'), [], new OperatorPerson('Contact'), 'editorial' === $offering ? $responsible : null),
            contact: new OperatorContact('public@example.org', '+49 221 1'),
            routing: new OperatorRouting(['contact@example.org'], ['system@example.org'], 'from@example.org', 'bounce@example.org', 'reply@example.org'),
            hostingProvider: 'Host',
            hostingCountry: 'DE',
            registerCourt: $register,
            registerNumber: $register,
        );
    }
}
