<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Messenger;

use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailDispatcher;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailResendDispatcher;
use App\Core\Mail\Application\MailRoutePolicy;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailIntentId;
use App\Core\Mail\Domain\MailIntentStatus;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Application\OperatorDelivery;
use App\Core\Site\Application\MailRoutingReader;
use App\Core\Site\Application\OperatorMailRouting;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Log\LoggerInterface;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\Uid\Uuid;

/**
 * Stores the MailIntent and queues SendMailIntent on the transport `async`, which runs on the same DBAL connection
 * (doctrine://default): both rows commit or roll back with the caller's transaction (R-95-51, R-95-62). Without an
 * outer transaction the dispatcher opens its own. The sender roles (From, envelope, public Reply-To) are resolved from
 * OperatorMailRouting, falling back to the MAIL_* environment, and snapshotted into the payload (R-95-50, R-95-52).
 * Logs carry occasion, role and intent ID, never an address or a field (R-95-70).
 */
final readonly class DoctrineMailDispatcher implements MailDispatcher, MailResendDispatcher
{
    public function __construct(
        private EntityManagerInterface $em,
        private MailIntents $intents,
        private MessageBusInterface $bus,
        private Clock $clock,
        private MailRoutingReader $routing,
        private MailConfiguration $mail,
        private MailRoutePolicy $routePolicy,
        private LoggerInterface $logger,
        private ?MailAccounts $accounts = null,
        private OperatorDelivery $delivery = new OperatorDelivery(),
    ) {
    }

    public function dispatch(NotificationRequest $request): string
    {
        $id = MailIntentId::derive($request->occasion, $request->recordId, $request->role, $request->address);
        $context = ['occasion' => $request->occasion, 'role' => $request->role, 'intentId' => $id];

        return $this->em->wrapInTransaction(function () use ($request, $id, $context): string {
            if ($this->intents->get($id) instanceof MailIntent) {
                $this->logger->info('Mail intent already queued.', $context);

                return $id;
            }
            $reason = $this->delivery->failure($request->role, $request->address);

            if (null !== $reason) {
                $this->intents->add(MailIntent::undelivered($request->occasion, $request->recordId, $request->role, $request->address, $this->clock->now(), $reason));
                $this->logger->warning('Operator notification not sent.', $context + ['result' => 'failed', 'reason' => $reason]);

                return $id;
            }
            $account = $this->accounts?->current();
            $route = $this->routePolicy->route($account, $request->address);
            $pinAccount = MailRoutePolicy::ACCOUNT === $route && $account instanceof \App\Core\Mail\Domain\MailAccount;
            $sender = $this->sender();

            if ($pinAccount) {
                $sender['fromName'] = $account->view()['fromName'];
            }

            if ($account instanceof \App\Core\Mail\Domain\MailAccount) {
                $sender['replyMode'] = $account->replyMode();
                $sender['signature'] = $account->signature();
                $sender['copyMode'] = $account->copyMode();
                $sender['sentFolder'] = $account->sentFolder();
                $sender['imapVerified'] = $account->imapVerified();
                $sender['imapAccountId'] = $account->id;
                $sender['imapAccountVersion'] = $account->version();
                $sender['imapFingerprint'] = $account->imapFingerprint();
            }
            $intent = MailIntent::queue($request->occasion, $request->recordId, $request->role, $request->address, ['request' => $request->toArray(), 'sender' => $sender], $this->clock->now(), $pinAccount ? $account->id : null, $pinAccount ? $account->version() : null, $pinAccount ? $account->smtpFingerprint() : null, $route);
            $this->intents->add($intent);
            $this->bus->dispatch(new SendMailIntent($intent->id));
            $this->logger->info('Mail intent queued.', $context);

            return $intent->id;
        });
    }

    public function cancelQueued(string $occasion, array $recordIds, string $reason): void
    {
        if (!$this->em->getConnection()->isTransactionActive()) {
            throw new \LogicException('Queued cancellation requires the source transaction.');
        }

        foreach (array_chunk($recordIds, 200) as $ids) {
            $this->em->createQuery('UPDATE ' . MailIntent::class . ' i SET i.status = :cancelled, i.failureReason = :reason WHERE i.occasion = :occasion AND i.recordId IN (:ids) AND i.status = :queued')
                ->setParameter('cancelled', MailIntentStatus::Cancelled)->setParameter('reason', $reason)
                ->setParameter('occasion', $occasion)->setParameter('ids', $ids)->setParameter('queued', MailIntentStatus::Queued)->execute();
        }
    }

    public function isNew(NotificationRequest $request): bool
    {
        return null === $this->delivery->failure($request->role, $request->address) && !$this->intents->get(MailIntentId::derive($request->occasion, $request->recordId, $request->role, $request->address)) instanceof MailIntent;
    }

    public function dispatchResend(NotificationRequest $request, MailIntent $original): string
    {
        return $this->em->wrapInTransaction(function () use ($request, $original): string {
            // Admission holds the shared lock: repeated clicks within 30 seconds reuse the queued resend.
            $recent = $this->em->getRepository(MailIntent::class)->findOneBy(['resendOf' => $original->id, 'address' => $request->address], ['createdAt' => 'DESC', 'id' => 'DESC']);

            if ($recent instanceof MailIntent && $recent->createdAt >= $this->clock->now()->modify('-30 seconds') && ($recent->payload()['request'] ?? null) === $request->toArray()) {
                return $recent->id;
            }
            $account = $this->accounts?->current();
            $route = $this->routePolicy->route($account, $request->address);
            $pinAccount = MailRoutePolicy::ACCOUNT === $route && $account instanceof \App\Core\Mail\Domain\MailAccount;
            $sender = $this->sender();

            if ($account instanceof \App\Core\Mail\Domain\MailAccount) {
                $sender += ['replyMode' => $account->replyMode(), 'signature' => $account->signature(), 'copyMode' => $account->copyMode(), 'sentFolder' => $account->sentFolder(), 'imapVerified' => $account->imapVerified(), 'imapAccountId' => $account->id, 'imapAccountVersion' => $account->version(), 'imapFingerprint' => $account->imapFingerprint()];
            }

            if ($pinAccount) {
                $sender['fromName'] = $account->view()['fromName'];
            }
            $intent = MailIntent::queueWithId(Uuid::v7()->toRfc4122(), $request->occasion, $request->recordId, $request->role, $request->address, ['request' => $request->toArray(), 'sender' => $sender], $this->clock->now(), $pinAccount ? $account->id : null, $pinAccount ? $account->version() : null, $pinAccount ? $account->smtpFingerprint() : null, $route, $original->id, $original->messageId());
            $this->intents->add($intent);
            $this->bus->dispatch(new SendMailIntent($intent->id));

            return $intent->id;
        });
    }

    /** @return array{from: string, bounce: string, publicReply: string} */
    private function sender(): array
    {
        $routing = ($this->routing)();

        if ($routing instanceof OperatorMailRouting) {
            return ['from' => $routing->fromAddress, 'bounce' => $routing->bounceAddress, 'publicReply' => $routing->publicReplyAddress];
        }
        $from = $this->mail->fromAddress;

        return [
            'from'        => $from,
            'bounce'      => '' !== $this->mail->bounceAddress ? $this->mail->bounceAddress : $from,
            'publicReply' => '' !== $this->mail->publicReplyAddress ? $this->mail->publicReplyAddress : $from,
        ];
    }
}
