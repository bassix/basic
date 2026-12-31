<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\ConfirmedMailbox;
use App\Core\Identity\Application\Area\AccountMails;
use App\Core\Identity\Application\Area\IssuedLink;
use App\Core\Identity\Application\Area\LinkRecord;
use App\Core\Identity\Application\Area\RegistrationLinks;
use App\Core\Shared\Application\AccountRoutes;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\CustomerRegistrationMode;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\Rejected;
use Psr\Log\LoggerInterface;
use Psr\Log\LogLevel;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Uid\Uuid;

/**
 * Somebody asks for a customer account (plan 31, 8.1; R-31-06, R-31-08, R-31-53 to R-31-55, R-31-95). Until the link of
 * the mail is redeemed there is a registration and nothing else: no customer is created, reserved or changed.
 *
 * The caller answers the same empty 202 whatever happens here, and nothing in the work tells the states of an address
 * apart: the same windows, the same lookups, one token, one sealed link, one mail and one transaction with the
 * same number of statements. When the silent mail window or the queue refuses, all of it still runs and only the
 * writes are left out, so the registration keeps its generation and the link from before stays valid.
 *
 * A mail to an address that is not free names nobody and says nothing about the request (R-95-15). The confirmation
 * does not repeat the name from the form either: it goes to an address nobody has proven yet.
 */
final readonly class RegisterCustomer
{
    public function __construct(
        private ConfirmedMailbox $mailbox,
        private CustomerRegistrationMode $mode,
        private RegistrationLinks $links,
        private RegistrationLocks $locks,
        private CustomerAccounts $accounts,
        private Registrations $registrations,
        private AccountMails $mails,
        private FieldSealer $sealer,
        private Clock $clock,
        private LoggerInterface $securityLogger,
        #[Autowire(env: 'APP_PUBLIC_BASE_URL')]
        private string $publicBaseUrl,
        private RenewsInvitations $invitations,
    ) {
    }

    /**
     * @param array<array-key, mixed> $body `email`, `firstName`, `lastName`, `locale`
     *
     * @throws Rejected 422 for the fields, 429 or 503 of the windows; nothing about the state of the address
     */
    public function __invoke(string $client, array $body): void
    {
        $values = $this->mailbox->input($body);
        $this->links->admitRequest($client, $values['address']);

        if ('open' === $this->mode->current()) {
            $this->locks->address($values['address'], fn () => $this->register($values));
        }
    }

    /** @param array{address: string, firstName: ?string, lastName: ?string, locale: string} $values */
    private function register(array $values): void
    {
        $email = $values['address'];
        $now = $this->clock->now();
        $refusal = $this->links->mailRefusal($email);
        $decision = RegistrationDecision::of($this->accounts->standingOf($email), $this->registrations->ofAddress($email), $now, $this->mailbox->legacyCustomer($email));
        $before = $decision->continues;
        // Every state gets an id, a lock and a token of its own; only a confirmation uses the id and the lock.
        $record = new LinkRecord($before->id ?? Uuid::v7()->toRfc4122(), ($before->generation ?? 0) + 1);

        $this->locks->registration($record->id, function () use ($decision, $record, $values, $now, $refusal): void {
            $step = $this->step($decision, $record, $values, $now);

            try {
                $outcome = $this->mails->within(function () use ($step, $refusal, $decision): string {
                    // Asked before the window is looked at, so a spent window does the same reads.
                    $fits = $this->mails->fits($step->mail);

                    if (null !== $refusal || !$fits) {
                        return $refusal ?? 'queue_full';
                    }
                    ($step->store)();
                    $this->mails->dispatch($step->mail, $step->noticeOwner, $decision->ownerKind);

                    return 'mailed';
                });
            } catch (RegistrationMoved) {
                // Nobody writes a registration without the address lock, but an invited person can accept at this
                // moment. The transaction is gone and no mail goes out; the answer stays the same.
                $outcome = 'conflict';
            }
            // The visitor never learns it, so the operator has to: until the hour is over nobody can register.
            $this->securityLogger->log(RegistrationLinks::SITE_ALLOWANCE === $outcome ? LogLevel::WARNING : LogLevel::INFO, 'Customer registration requested.', [
                'event'          => 'customer_registration_requested',
                'result'         => $outcome,
                'state'          => $decision->row,
                'registrationId' => $step->registrationId,
            ]);
        });
    }

    /**
     * Mail and writes of the row that decided. Each row issues one token, seals one link and does the same statements.
     *
     * @param array{address: string, firstName: ?string, lastName: ?string, locale: string} $values
     */
    private function step(RegistrationDecision $decision, LinkRecord $record, array $values, \DateTimeImmutable $now): RegistrationStep
    {
        if (RegistrationDecision::INVITE === $decision->mail) {
            $invitation = $this->invitations->renewed((string) $decision->ownerId, $values['address'], $values['locale'], $now);

            return new RegistrationStep($invitation->mail, fn () => $this->invitations->store($invitation));
        }
        $link = $this->links->issue($record, $now);
        $confirm = RegistrationDecision::CONFIRM === $decision->mail;
        $before = $decision->continues;
        $next = match (true) {
            !$confirm                       => null,
            $before instanceof Registration => $before->askedAgain($values, $link, $now),
            default                         => Registration::started($record->id, $values, $link, $now),
        };
        $mail = $this->mails->to(
            $confirm ? $record->id : (string) $decision->ownerId,
            $values['address'],
            null,
            $values['locale'],
            $decision->mail,
            $confirm ? $link->id : Uuid::v7()->toRfc4122(),
            $this->fields($decision->mail, $link, $values['locale']),
        );

        return new RegistrationStep($mail, function () use ($next, $before, $record, $now): void {
            if ($next instanceof Registration) {
                $this->registrations->store($next, $before);
            }
            $this->invitations->balance($record->id, $now);
        }, $next?->id, $confirm ? null : $decision->ownerId);
    }

    /**
     * The link and its end for a confirmation, the sign-in page for the holder of an account, nothing for a closed one.
     * Sealing takes the same work for every mail. Both addresses are the pages of today, which exist and keep their
     * address when the switch points them at this area (#2515): a link sent before works after it. Until then the
     * confirmation page asks today's area, which answers the neutral 410 and uses nothing up.
     *
     * @return array<string, string>
     */
    private function fields(string $occasion, IssuedLink $link, string $locale): array
    {
        $confirm = RegistrationDecision::CONFIRM === $occasion;
        $sealed = $this->sealer->seal(rtrim($this->publicBaseUrl, '/') . AccountRoutes::path($locale, $confirm ? 'confirm' : 'sign-in') . ($confirm ? '?token=' . $link->raw : ''));
        $expires = $this->mails->dateIn($link->expiresAt, $locale);

        return match ($occasion) {
            RegistrationDecision::CONFIRM => ['link' => $sealed, 'expiresAt' => $expires],
            RegistrationDecision::EXISTS  => ['link' => $sealed],
            default                       => [],
        };
    }
}
