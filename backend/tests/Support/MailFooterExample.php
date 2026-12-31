<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\OperatorFooterSnapshot;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use App\Core\Site\Application\GetOperatorMailFooter;
use App\Core\Site\Application\GetPublicOperator;
use App\Core\Site\Application\OperatorRules;
use App\Core\Site\Application\PublicContacts;
use App\Core\Site\Application\ReleasedConditionalFields;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\Operator;
use App\Core\Site\Domain\OperatorAddress;
use App\Core\Site\Domain\OperatorContact;
use App\Core\Site\Domain\OperatorDraft;
use App\Core\Site\Domain\OperatorPeople;
use App\Core\Site\Domain\OperatorPerson;
use App\Core\Site\Domain\OperatorRouting;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\FilesystemLegalContent;
use Psr\Log\NullLogger;

/** Deterministic public operator and distinctive private canaries for mails and their style guide previews. */
final class MailFooterExample
{
    public const array INTERNAL = [
        'canary-contact-recipient@example.invalid', 'canary-system-recipient@example.invalid',
        'canary-moderation-recipient@example.invalid', 'canary-from@example.invalid',
        'canary-bounce@example.invalid', 'canary-reply@example.invalid',
    ];
    public static function modules(bool $contact = true): ModuleGate
    {
        $states = new readonly class($contact) implements ModuleStates {
            public function __construct(private bool $contact)
            {
            }

            public function active(string $id): ?bool
            {
                return 'contact' === $id ? $this->contact : null;
            }

            public function save(string $id, bool $active): void
            {
                throw new \LogicException('Read only.');
            }
        };
        $definitions = ModuleManifest::load(\dirname(__DIR__, 2) . '/config/modules.yaml', __FILE__ . '.absent');

        return new ModuleGate($definitions, $states, new NullLogger());
    }

    public static function operator(bool $sparse = false): OperatorDraft
    {
        // A footer example needs neither owner nor contact person; the sparse variant lacks the public channels as well.
        return new OperatorDraft(
            OperatorEdit::policy(),
            legalName: 'Example Studio GmbH',
            legalForm: 'gmbh',
            offering: 'company',
            address: new OperatorAddress('Meßweg', '7', '41542', 'Dormagen', 'DE', $sparse ? null : 'Second floor', $sparse ? null : 'Nordrhein-Westfalen'),
            people: new OperatorPeople(new OperatorPerson(''), $sparse ? [] : [new OperatorPerson('Alex Example', email: 'private-representative@example.invalid')], new OperatorPerson('')),
            contact: new OperatorContact($sparse ? '' : 'public@example.com', $sparse ? '' : '+49 221 4710100', $sparse ? null : '+49 171 5550101', $sparse ? null : '+49 171 5550102', 'private-fax-canary', $sparse ? null : 'https://example.com/contact?source=mail&lang=en'),
            routing: new OperatorRouting([self::INTERNAL[0]], [self::INTERNAL[1]], self::INTERNAL[3], self::INTERNAL[4], self::INTERNAL[5], [self::INTERNAL[2]], 'private-dpo@example.invalid'),
            hostingProvider: 'private-hosting-canary',
            hostingCountry: 'DE',
            registerCourt: $sparse ? null : 'Example District Court',
            registerNumber: $sparse ? null : 'HRB EXAMPLE',
            vatId: $sparse ? null : 'DE-EXAMPLE-VAT',
        );
    }

    public static function snapshot(bool $sparse = false, ?Operator $operator = null): OperatorFooterSnapshot
    {
        $site = new readonly class($operator ?? self::operator($sparse)) implements SiteRepository {
            public function __construct(private Operator $record)
            {
            }

            public function operator(): Operator
            {
                return $this->record;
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
        $backend = \dirname(__DIR__, 2);
        $public = new GetPublicOperator($site, new ReleasedConditionalFields(OperatorRules::fromFile($backend . '/config/operator-rules.yaml')));
        $footer = new GetOperatorMailFooter(
            $public,
            new PublicContacts($site),
            new FilesystemLegalContent($backend . '/../content'),
            self::modules(),
            'https://example.com'
        );

        return $footer(Settings::LOCALES) ?? throw new \LogicException('The example operator is required.');
    }
}
