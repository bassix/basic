<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Site\Application\ContactKind;
use App\Core\Site\Application\GetPublicOperator;
use App\Core\Site\Application\OperatorRules;
use App\Core\Site\Application\PublicContacts;
use App\Core\Site\Application\ReleasedConditionalFields;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\Operator;
use App\Core\Site\Domain\OperatorDeveloper;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Presentation\Api\Resource\OperatorPublic;
use App\Tests\Support\CanaryOperator;
use App\Tests\Support\MaskedParts;
use App\Tests\Support\OperatorEdit;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class GetPublicOperatorTest extends TestCase
{
    /** The positive field list (R-95-07): changing it is a deliberate decision, never a side effect. */
    private const array PUBLIC_FIELDS = ['legalName', 'tradeName', 'legalForm', 'owner', 'representatives', 'contactPerson', 'responsiblePerson', 'address', 'contacts', 'website', 'details', 'developer'];

    /** Operator fields that no public view reads. Every other field must be read by the mapper (see the next test). */
    private const array NEVER_PUBLIC = [
        'id', 'offering', 'publicEmail', 'publicPhone', 'mobile', 'whatsapp', 'fax', 'contactRecipients', 'systemRecipients', 'moderationRecipients',
        'fromAddress', 'bounceAddress', 'publicReplyAddress', 'dpoEmail',
    ];

    public function testMapperAndResourceExposeExactlyTheAllowlist(): void
    {
        $canary = CanaryOperator::create();
        $view = $this->view($canary->operator);

        self::assertNotNull($view);
        self::assertSame(self::PUBLIC_FIELDS, array_keys($view));
        self::assertSame(self::PUBLIC_FIELDS, array_map(static fn (\ReflectionProperty $property): string => $property->getName(), new \ReflectionClass(OperatorPublic::class)->getProperties()));
        self::assertSame(['email', 'phone', 'mobile', 'whatsapp', 'fax'], array_keys($view['contacts']));
        self::assertSame(['street', 'houseNumber', 'addressSuffix', 'postalCode', 'city', 'region', 'countryCode'], array_keys($view['address']));
        self::assertArrayNotHasKey('dpoEmail', $view['details']);
    }

    public function testANewOperatorFieldIsNotPublicByDefault(): void
    {
        $operatorFields = array_map(static fn (\ReflectionProperty $property): string => $property->getName(), new \ReflectionClass(Operator::class)->getProperties());
        $canary = CanaryOperator::create(developer: true);
        OperatorEdit::plant($canary->operator, 'id', 1938754217);
        $encoded = json_encode($this->view($canary->operator), \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_SLASHES);
        self::assertStringNotContainsString('1938754217', $encoded, 'The internal row identifier is not public.');

        foreach ($canary->hidden as $hidden) {
            self::assertStringNotContainsString($hidden, $encoded);
        }

        foreach ($canary->visible as $visible) {
            self::assertStringContainsString($visible, $encoded);
        }
        // Adding a field to Operator fails here until it is classified; classifying it public requires editing the mapper.
        $unclassified = array_diff($operatorFields, self::NEVER_PUBLIC, $this->publicSources());
        self::assertSame([], array_values($unclassified), 'Classify every new Operator field as public source or never public.');
    }

    public function testContactsAreMaskedAndFollowThePublicValues(): void
    {
        $canary = CanaryOperator::create();
        $operator = $canary->operator;
        OperatorEdit::plant($operator, 'whatsapp', null);
        $view = $this->view($operator);

        self::assertNotNull($view);
        self::assertSame(['email', 'phone', 'mobile', 'fax'], array_keys($view['contacts']), 'A kind without a value is omitted.');
        $contacts = new PublicContacts($this->repository($operator));

        foreach (ContactKind::cases() as $kind) {
            $value = $contacts->value($kind);

            if (null === $value) {
                self::assertArrayNotHasKey($kind->value, $view['contacts']);

                continue;
            }

            self::assertSame($kind->value, $view['contacts'][$kind->value]['kind']);
            self::assertSame($value, MaskedParts::decode($view['contacts'][$kind->value]['parts']));
            self::assertNotContains($value, $view['contacts'][$kind->value]['parts']);
        }
        self::assertSame($canary->contacts['email'], MaskedParts::decode($view['contacts']['email']['parts']));
        self::assertSame($operator->publicEmail, $contacts->value(ContactKind::Email));
        self::assertSame(ContactKind::Fax, ContactKind::tryFrom('fax'));
    }

    public function testAnEmptyContactValueIsOmittedInsteadOfFailing(): void
    {
        $operator = CanaryOperator::create()->operator;
        OperatorEdit::plant($operator, 'mobile', '');
        OperatorEdit::plant($operator, 'whatsapp', '   ');
        $view = $this->view($operator);

        self::assertNotNull($view);
        self::assertSame(['email', 'phone', 'fax'], array_keys($view['contacts']));
    }

    public function testTheWebsiteIsPublicPlainTextWhenItIsAnHttpsUrl(): void
    {
        $canary = CanaryOperator::create();
        $view = $this->view($canary->operator);

        self::assertNotNull($view);
        self::assertSame($canary->operator->website, $view['website']);
        self::assertStringStartsWith('https://canary-website-', (string) $view['website']);
    }

    public function testDeveloperHasOnlyItsBusinessFieldsAndPartialLegacyDataStaysHidden(): void
    {
        $operator = CanaryOperator::create()->operator;
        $view = $this->view($operator);
        self::assertNotNull($view);
        self::assertNull($view['developer']);
        $operator->changeDeveloper(OperatorEdit::policy(), new OperatorDeveloper('Agency', 'Studio street', '12345', 'Berlin', 'DE', '+49 30 123', 'credit@example.org', 'https://agency.example.org'));
        $view = $this->view($operator);
        self::assertNotNull($view);
        self::assertSame('Agency', $view['developer']['company']);
        self::assertSame('phone', $view['developer']['phone']['kind']);
        self::assertSame('+49 30 123', MaskedParts::decode($view['developer']['phone']['parts']));
        self::assertSame('email', $view['developer']['email']['kind']);
        self::assertSame('credit@example.org', MaskedParts::decode($view['developer']['email']['parts']));

        foreach ([null, '', '  '] as $company) {
            OperatorEdit::plant($operator, 'developerCompany', $company);
            $view = $this->view($operator);
            self::assertNotNull($view);
            self::assertNull($view['developer'], 'A stored partial group must not be published.');
            self::assertStringNotContainsString('Studio street', json_encode($view, \JSON_THROW_ON_ERROR));
        }
        $operator->changeDeveloper(OperatorEdit::policy(), new OperatorDeveloper(street: 'Studio street', email: 'credit@example.org'));
        self::assertSame('credit@example.org', $operator->developerEmail);
        $view = $this->view($operator);
        self::assertNotNull($view);
        self::assertNull($view['developer']);
        $operator->changeDeveloper(OperatorEdit::policy(), new OperatorDeveloper('Agency', street: '', phone: ' '));
        $view = $this->view($operator);
        self::assertNotNull($view);
        self::assertSame(['company' => 'Agency', 'street' => null, 'postalCode' => null, 'city' => null, 'countryCode' => null, 'phone' => null, 'email' => null, 'url' => null], $view['developer']);
    }

    public function testNoWebsiteOrAStoredNonHttpsValueYieldsNull(): void
    {
        $operator = CanaryOperator::create()->operator;
        OperatorEdit::plant($operator, 'website', null);
        $this->assertWebsiteIsNull($operator);

        foreach (['javascript:alert(1)', 'http://example.org', 'https://user@example.org', 'https://example.org/a@b.invalid', "https://example.org/\n"] as $stored) {
            OperatorEdit::plant($operator, 'website', $stored);
            $this->assertWebsiteIsNull($operator, $stored);
        }
    }

    #[DataProvider('websitesCarryingANumber')]
    public function testAStoredWebsiteThatCarriesAPhoneNumberIsNotPublished(string $website): void
    {
        $operator = CanaryOperator::create()->operator;
        OperatorEdit::plant($operator, 'website', $website);

        $this->assertWebsiteIsNull($operator, $website);
    }

    /** @return iterable<string, array{string}> */
    public static function websitesCarryingANumber(): iterable
    {
        yield 'wa.me link with the public phone' => ['https://wa.me/492214710142'];

        yield 'wa.me link with any other number' => ['https://wa.me/491515550101'];

        yield 'extension appended' => ['https://wa.me/492214710142?ext=123'];

        yield 'national format with separators' => ['https://example.org/call/0221-4710142'];

        yield 'subscriber digits in the host' => ['https://555-0142.example.org/x'];

        yield 'percent-encoded separators' => ['https://example.org/p/555%200142'];

        yield 'query parameter' => ['https://api.whatsapp.com/send?phone=491515550177'];
    }

    public function testAWebsiteWithShortDigitRunsIsPublished(): void
    {
        $operator = CanaryOperator::create()->operator;
        OperatorEdit::plant($operator, 'website', 'https://example.org:8443/shop/20/10/page-12345');
        $view = $this->view($operator);

        self::assertNotNull($view);
        self::assertSame('https://example.org:8443/shop/20/10/page-12345', $view['website']);
    }

    public function testTheConstructorRefusesAWebsiteThatIsNotAnHttpsUrl(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        CanaryOperator::create(website: 'http://example.org');
    }

    public function testSameAsOwnerResolvesToTheOwnerNameAndNothingElse(): void
    {
        $operator = CanaryOperator::create()->operator;
        OperatorEdit::plant($operator, 'contactPerson', ['sameAs' => 'owner']);
        OperatorEdit::plant($operator, 'responsiblePerson', null);
        $view = $this->view($operator);

        self::assertNotNull($view);
        self::assertSame($operator->owner['name'], $view['contactPerson']);
        self::assertNull($view['responsiblePerson']);
    }

    public function testMissingOperatorYieldsNoViewAndNoContactValue(): void
    {
        self::assertNull($this->view(null));
        self::assertNull(new PublicContacts($this->repository(null))->value(ContactKind::Email));
    }

    public function testUnreleasedConditionalDetailsStayPrivateEvenWhenSetOnTheEntity(): void
    {
        $canary = CanaryOperator::create('sole_proprietor', 'company');
        self::assertNotNull($canary->operator->responsiblePerson);
        self::assertNotNull($canary->operator->responsibleAddress);
        self::assertContains($canary->operator->responsibleAddress, $canary->hidden);
        self::assertContains($canary->operator->responsiblePerson['name'], $canary->hidden);
        $view = $this->view($canary->operator);

        self::assertNotNull($view);
        self::assertNull($view['details']['registerCourt']);
        self::assertNull($view['details']['registerNumber']);
        self::assertNull($view['details']['responsibleAddress']);
        self::assertNull($view['responsiblePerson']);
        self::assertSame($canary->operator->vatId, $view['details']['vatId']);
        $encoded = json_encode($view, \JSON_THROW_ON_ERROR);

        foreach ($canary->hidden as $hidden) {
            self::assertStringNotContainsString($hidden, $encoded);
        }
    }

    public function testReleasedConditionalDetailsArePublishedForRegisterFormAndEditorialOffering(): void
    {
        $canary = CanaryOperator::create('gmbh', 'editorial');
        $view = $this->view($canary->operator);

        self::assertNotNull($view);
        self::assertSame($canary->operator->registerCourt, $view['details']['registerCourt']);
        self::assertSame($canary->operator->registerNumber, $view['details']['registerNumber']);
        self::assertSame($canary->operator->responsibleAddress, $view['details']['responsibleAddress']);
        self::assertSame($canary->operator->responsiblePerson['name'] ?? null, $view['responsiblePerson']);
    }

    private function assertWebsiteIsNull(Operator $operator, string $message = ''): void
    {
        $view = $this->view($operator);

        self::assertNotNull($view);
        self::assertArrayHasKey('website', $view);
        self::assertNull($view['website'], $message);
    }

    /** @return list<string> Operator fields the mapper reads (publicly visible through the allowlist) */
    private function publicSources(): array
    {
        return [
            'legalName', 'tradeName', 'legalForm', 'owner', 'representatives', 'contactPerson', 'responsiblePerson',
            'street', 'houseNumber', 'addressSuffix', 'postalCode', 'city', 'region', 'countryCode',
            'registerCourt', 'registerNumber', 'vatId', 'economicId', 'supervisoryAuthority', 'professionalInfo', 'dpoName', 'responsibleAddress', 'hostingProvider', 'hostingCountry',
            'website',
            'developerCompany', 'developerStreet', 'developerPostalCode', 'developerCity', 'developerCountryCode', 'developerPhone', 'developerEmail', 'developerUrl',
        ];
    }

    /** @return array<string, mixed>|null */
    private function view(?Operator $operator): ?array
    {
        return new GetPublicOperator($this->repository($operator), new ReleasedConditionalFields(OperatorRules::fromFile(\dirname(__DIR__, 3) . '/config/operator-rules.yaml')))();
    }

    private function repository(?Operator $operator): SiteRepository
    {
        return new readonly class($operator) implements SiteRepository {
            public function __construct(private ?Operator $operator)
            {
            }

            public function operator(): ?Operator
            {
                return $this->operator;
            }

            public function settings(bool $fresh = false, bool $withPreferences = true): ?Settings
            {
                return null;
            }

            public function saveSettings(Settings $settings): void
            {
                throw new \LogicException('Read only.');
            }

            public function saveOperator(Operator $operator): void
            {
                throw new \LogicException('Read only.');
            }
        };
    }
}
