<?php

declare(strict_types=1);

namespace App\Core\Site\Infrastructure\Persistence;

use App\Core\Shared\Application\InitialMailRecipients;
use App\Core\Shared\Application\MailAddressCheck;
use App\Core\Shared\Application\Seeder;
use App\Core\Site\Application\OperatorRecord;
use App\Core\Site\Application\OperatorRules;
use App\Core\Site\Domain\Operator;
use App\Core\Site\Domain\OperatorAddress;
use App\Core\Site\Domain\OperatorContact;
use App\Core\Site\Domain\OperatorDraft;
use App\Core\Site\Domain\OperatorInvalid;
use App\Core\Site\Domain\OperatorPeople;
use App\Core\Site\Domain\OperatorPerson;
use App\Core\Site\Domain\OperatorRouting;
use Doctrine\DBAL\LockMode;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Fictional demo company at the project's real office address. Contacts use canaries and reserved drama numbers;
 * the register court is Amtsgericht Neuss, while registration, tax and professional data are marked DEMO.
 * Only an exact legacy seed profile is upgraded. Edited or configured operators, including intentionally empty
 * values, are preserved. No real business registration, tax identity or professional qualification is asserted.
 * Developer credit starts empty; a chosen developer makes a legacy profile edited and is never overwritten.
 */
final readonly class OperatorSeeder implements Seeder
{
    private const string WEBSITE = 'https://example.org';

    private const string WHATSAPP = '+49 151 5550143';

    private const string PUBLIC_EMAIL = 'hello@demo-studio.invalid';

    public function __construct(
        private EntityManagerInterface $em,
        private OperatorRules $policy,
        #[Autowire('%kernel.environment%')]
        private string $environment = 'test',
        #[Autowire('%env(default:app.mail_runtime_default:DOCKER_MODE)%')]
        private string $mode = 'prod',
        private InitialMailRecipients $initial = new InitialMailRecipients(),
    ) {
    }

    public function seed(): void
    {
        $existing = $this->em->find(Operator::class, 1);

        $production = 'prod' === $this->environment && 'prod' === strtolower(trim($this->mode));

        if (null === $existing) {
            $this->em->persist($this->demo(null, $production));
            $this->em->flush();

            return;
        }

        // Refresh discards local changes. Leave pending edits and their flush to the caller.
        $this->em->initializeObject($existing);
        $unit = $this->em->getUnitOfWork();

        if ($unit->isScheduledForInsert($existing) || $unit->isScheduledForUpdate($existing)) {
            return;
        }

        $original = $unit->getOriginalEntityData($existing);

        foreach (Operator::FIELDS as $field) {
            if (!array_key_exists($field, $original) || $original[$field] !== $existing->{$field}) {
                return;
            }
        }

        // A clean managed copy can still predate an administrator edit.
        $this->em->getConnection()->transactional(function () use ($existing, $production): void {
            $this->em->refresh($existing, LockMode::PESSIMISTIC_WRITE);

            if ($this->isLegacyDemo($existing)) {
                $existing->replaceWith($this->demo($existing, $production));
                $this->em->flush();
            }
        });
    }

    private function isLegacyDemo(Operator $operator): bool
    {
        try {
            return $this->matchesLegacy($operator);
        } catch (OperatorInvalid) {
            // A stored value that today's rules refuse is an edited value, never the seed.
            return false;
        }
    }

    private function matchesLegacy(Operator $operator): bool
    {
        // These optional values were introduced after the initial demo. Only their known seed variants qualify.
        $legacy = $this->legacy($operator);

        foreach (['website', 'whatsapp', 'dpoEmail'] as $field) {
            if (null !== $operator->{$field} && $operator->{$field} !== $this->legacy(null)->{$field}) {
                return false;
            }
        }

        if ([] !== $operator->moderationRecipients && $operator->moderationRecipients !== $this->legacy(null)->moderationRecipients) {
            return false;
        }

        $stored = OperatorRecord::of($operator);
        $initial = OperatorRecord::of($legacy);

        if ('canary-public-email@public.invalid' === $operator->publicEmail) {
            // Only upgrade an exact former seed. A single operator edit protects the whole record.
            $initial['publicEmail'] = $operator->publicEmail;
            $previous = OperatorRecord::of($this->demo(null));
            $previous['publicEmail'] = $operator->publicEmail;
            $previous['tradeName'] = 'Fictional demo - replace before publication';

            return $stored === $initial || $stored === $previous;
        }

        return $stored === $initial;
    }

    /** The complete demo; an optional value that an existing legacy row already holds (or cleared) is kept. */
    private function demo(?Operator $kept, bool $production = false): Operator
    {
        // A manual seed can run without the deployment preflight. Never persist a reserved destination.
        if ($production) {
            $check = new MailAddressCheck();
            $this->initial->inspect($check);

            if ([] !== $check->reserved) {
                throw new \InvalidArgumentException('Reserved mail domain in ' . implode(', ', array_keys($check->reserved)));
            }
        }

        $legacy = $this->legacy($kept);

        return new Operator(
            $production ? $this->policy->forInitialMailSetup() : $this->policy,
            legalName: $legacy->legalName,
            legalForm: $legacy->legalForm,
            offering: 'editorial',
            address: new OperatorAddress($legacy->street, $legacy->houseNumber, $legacy->postalCode, $legacy->city, $legacy->countryCode, 'Demo office', 'Nordrhein-Westfalen'),
            people: new OperatorPeople(
                OperatorPerson::of($legacy->owner) ?? throw new \LogicException('The demo owner is missing.'),
                array_map(static fn (array $person): OperatorPerson => OperatorPerson::of($person) ?? throw new \LogicException('A demo representative is empty.'), $legacy->representatives),
                OperatorPerson::sameAsOwner(),
                OperatorPerson::sameAsOwner(),
                'Meßweg 7, 41542 Dormagen, DE (fictional company, real office address)',
            ),
            contact: new OperatorContact($legacy->publicEmail, $legacy->publicPhone, '+49 151 5550144', $kept->whatsapp ?? self::WHATSAPP, null, $kept->website ?? self::WEBSITE),
            routing: $production ? new OperatorRouting($this->initial->contactRecipients, $this->initial->systemRecipients, '', '', '') : new OperatorRouting($legacy->contactRecipients, $legacy->systemRecipients, $legacy->fromAddress, $legacy->bounceAddress, $legacy->publicReplyAddress, $legacy->moderationRecipients, $legacy->dpoEmail),
            hostingProvider: $legacy->hostingProvider,
            hostingCountry: $legacy->hostingCountry,
            tradeName: 'Demo Studio',
            registerCourt: 'Amtsgericht Neuss',
            registerNumber: 'DEMO-HRB',
            vatId: 'DEMO-VAT',
            economicId: 'DEMO-ECONOMIC-ID',
            supervisoryAuthority: 'Fictional demo supervisory authority',
            professionalInfo: 'Fictional demo profession; no real qualification or chamber membership.',
            dpoName: 'Demo Privacy Officer (fictional)',
        );
    }

    /** The initial demo; the optional values that came later are those of the row when given. */
    private function legacy(?Operator $row): OperatorDraft
    {
        return new OperatorDraft(
            $this->policy,
            legalName: 'Demo Studio GmbH',
            legalForm: 'gmbh',
            offering: 'company',
            address: new OperatorAddress('Meßweg', '7', '41542', 'Dormagen', 'DE'),
            people: new OperatorPeople(
                new OperatorPerson('Alex Demo', null, 'canary-owner-private@owner.invalid', '+49 151 5550101'),
                [new OperatorPerson('Alex Demo'), new OperatorPerson('Sam Example', null, 'canary-rep-private@owner.invalid')],
                OperatorPerson::sameAsOwner(),
            ),
            contact: new OperatorContact(self::PUBLIC_EMAIL, '+49 221 4710142', null, $row instanceof Operator ? $row->whatsapp : self::WHATSAPP, null, $row instanceof Operator ? $row->website : self::WEBSITE),
            routing: new OperatorRouting(
                ['canary-contact-recipient@internal.invalid'],
                ['canary-system-recipient@internal.invalid'],
                'canary-from@internal.invalid',
                'canary-bounce@internal.invalid',
                'canary-public-reply@internal.invalid',
                $row instanceof Operator ? $row->moderationRecipients : ['canary-moderation-recipient@internal.invalid'],
                $row instanceof Operator ? $row->dpoEmail : 'canary-dpo@internal.invalid',
            ),
            hostingProvider: 'Demo Hosting',
            hostingCountry: 'DE',
        );
    }
}
