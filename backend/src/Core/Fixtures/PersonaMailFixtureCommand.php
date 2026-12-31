<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Mail\Application\MailRoutePolicy;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Domain\FixtureLoad;
use App\Core\Site\Application\AdministerOperator;
use App\Core\Site\Application\OperatorRecord;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Attribute\Option;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\StreamableInputInterface;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/** No automatic caller: the persona runtime adapter invokes this only after protocol proof. */
#[AsCommand(name: 'app:fixtures:persona-mail', description: 'Configure only the untouched synthetic operator routes from verified persona identities on stdin.')]
final readonly class PersonaMailFixtureCommand
{
    private const string INITIALIZED = 'persona-mail-initialized';

    /** @param array<string,mixed> $fixture */
    public function __construct(
        private AdministerOperator $operator,
        private MailRoutePolicy $policy,
        private EntityManagerInterface $entities,
        private Transaction $transaction,
        private array $fixture,
        #[Autowire('%env(default::DEV_NATIVE_MAILER_HOST)%')]
        private ?string $nativeHost = null,
    ) {
    }

    public function __invoke(
        InputInterface $input,
        OutputInterface $output,
        #[Option('Confirm persona setup after provisioning and successful protocol checks.')]
        bool $personaSetup = false,
        #[Option('Explicitly replace a previous fixture mapping only while the entire operator remains untouched.')]
        bool $rerun = false,
    ): int {
        try {
            if (!$personaSetup || !in_array($this->policy->mode, ['dev', 'minimal', 'e2e', 'staging'], true)) {
                throw new \DomainException();
            }
            $stream = $input instanceof StreamableInputInterface ? $input->getStream() : null;
            $bytes = stream_get_contents($stream ?? \STDIN, 1025);
            $identities = false === $bytes || strlen($bytes) > 1024 ? null : json_decode($bytes, true, 4, \JSON_THROW_ON_ERROR);

            if (!is_array($identities) || 3 !== count($identities)
                || !is_string($identities['admin'] ?? null) || !is_string($identities['editorial'] ?? null) || !is_string($identities['contact'] ?? null)) {
                throw new \DomainException();
            }
            $users = implode(',', [$identities['admin'], $identities['editorial'], $identities['contact']]);
            $endpoint = ['host' => (string) ($this->fixture['MAIL_TEST_SMTP_HOST'] ?? ''), 'port' => (int) ($this->fixture['MAIL_TEST_SMTP_PORT'] ?? 0),
                'encryption'    => (string) ($this->fixture['MAIL_TEST_SMTP_ENCRYPTION'] ?? ''), 'username' => $identities['admin'], 'password' => null];

            if ($users !== ($this->fixture['MAIL_TEST_SMTP_USERS'] ?? null)
                || !MailRoutePolicy::admitsFixtureEndpoint(
                    $endpoint,
                    $this->fixture['MAIL_TEST_SMTP_HOST'] ?? null,
                    $this->fixture['MAIL_TEST_SMTP_PORT'] ?? null,
                    $this->fixture['MAIL_TEST_SMTP_ENCRYPTION'] ?? null,
                    $users,
                    $this->nativeHost
                )) {
                throw new \DomainException();
            }
            $this->transaction->runWriting(function () use ($identities, $rerun): void {
                $record = $this->operator->record();

                if (null === $record) {
                    throw new \DomainException();
                }
                $initialized = $this->entities->find(FixtureLoad::class, self::INITIALIZED);

                /** @var list<FixtureLoad> $receipts */
                $receipts = $this->entities->createQuery('SELECT f FROM ' . FixtureLoad::class . ' f WHERE f.id LIKE :prefix AND f.id <> :marker')
                    ->setParameter('prefix', 'persona-mail-%')->setParameter('marker', self::INITIALIZED)->setMaxResults(2)->getResult();
                // Multiple legacy receipts cannot prove which mapping is current. Refuse rather than reclaim an edit.
                $current = 1 === count($receipts) ? $receipts[0] : null;
                $owned = $current instanceof FixtureLoad && $current->id === $this->receipt($record);
                $mapped = [...$record, 'contactRecipients' => [$identities['contact']], 'systemRecipients' => [$identities['admin']], 'moderationRecipients' => [$identities['editorial']]];

                if ($owned && $record === $mapped) {
                    return;
                }

                $firstSetup = null === $initialized && [] === $receipts && $record === $this->syntheticOperator();

                if (!$firstSetup && (!$owned || !$rerun)) {
                    throw new \DomainException();
                }
                $saved = $this->operator->replace($mapped);

                if ($current instanceof FixtureLoad) {
                    $this->entities->remove($current);
                }
                $this->entities->persist(new FixtureLoad($this->receipt($saved)));

                if (null === $initialized) {
                    $this->entities->persist(new FixtureLoad(self::INITIALIZED));
                }
            });
            $output->writeln('Persona fixture routes ready; installation account and copy settings preserved.');

            return Command::SUCCESS;
        } catch (\Throwable) {
            // Never include stdin, operator data or an exception message in console output.
            $output->writeln('Persona fixture refused: require bounded setup and an untouched synthetic operator; identity changes require --rerun.');

            return Command::FAILURE;
        }
    }

    /** @param array<string,mixed> $record */
    private function receipt(array $record): string
    {
        return 'persona-mail-' . substr(hash('sha256', json_encode($record, \JSON_THROW_ON_ERROR)), 0, 51);
    }

    /** Exact current starter seed, including private fields; a label alone never establishes fixture ownership.
     * @return array<string,mixed>
     */
    private function syntheticOperator(): array
    {
        return array_replace(array_fill_keys(OperatorRecord::FIELDS, null), [
            'legalName'            => 'Demo Studio GmbH', 'tradeName' => 'Demo Studio', 'legalForm' => 'gmbh', 'offering' => 'editorial',
            'owner'                => ['name' => 'Alex Demo', 'email' => 'canary-owner-private@owner.invalid', 'phone' => '+49 151 5550101'],
            'representatives'      => [['name' => 'Alex Demo'], ['name' => 'Sam Example', 'email' => 'canary-rep-private@owner.invalid']],
            'contactPerson'        => ['sameAs' => 'owner'], 'responsiblePerson' => ['sameAs' => 'owner'],
            'street'               => 'Meßweg', 'houseNumber' => '7', 'addressSuffix' => 'Demo office', 'postalCode' => '41542', 'city' => 'Dormagen', 'region' => 'Nordrhein-Westfalen', 'countryCode' => 'DE',
            'publicEmail'          => 'hello@demo-studio.invalid', 'publicPhone' => '+49 221 4710142', 'mobile' => '+49 151 5550144', 'whatsapp' => '+49 151 5550143', 'website' => 'https://example.org',
            'contactRecipients'    => ['canary-contact-recipient@internal.invalid'], 'systemRecipients' => ['canary-system-recipient@internal.invalid'], 'moderationRecipients' => ['canary-moderation-recipient@internal.invalid'],
            'fromAddress'          => 'canary-from@internal.invalid', 'bounceAddress' => 'canary-bounce@internal.invalid', 'publicReplyAddress' => 'canary-public-reply@internal.invalid',
            'registerCourt'        => 'Amtsgericht Neuss', 'registerNumber' => 'DEMO-HRB', 'vatId' => 'DEMO-VAT', 'economicId' => 'DEMO-ECONOMIC-ID',
            'supervisoryAuthority' => 'Fictional demo supervisory authority', 'professionalInfo' => 'Fictional demo profession; no real qualification or chamber membership.',
            'dpoName'              => 'Demo Privacy Officer (fictional)', 'dpoEmail' => 'canary-dpo@internal.invalid',
            'responsibleAddress'   => 'Meßweg 7, 41542 Dormagen, DE (fictional company, real office address)', 'hostingProvider' => 'Demo Hosting', 'hostingCountry' => 'DE',
        ]);
    }
}
