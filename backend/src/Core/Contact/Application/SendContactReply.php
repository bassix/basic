<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Contact\Domain\ContactReply;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Contact\Domain\ContactRequestStatus;
use App\Core\Mail\Application\MailContentRenderer;
use App\Core\Mail\Application\MailDispatcher;
use App\Core\Shared\Application\AntiSpam\BudgetCheck;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;

/** One persisted reply and intent per client operation, atomically with queue admission. */
final readonly class SendContactReply
{
    public const string OCCASION = 'contact-reply';
    public const int MAX_MESSAGE = 20000;

    public function __construct(
        private ContactRequests $requests,
        private ContactReplies $replies,
        private ContactReplyMail $mail,
        private MailDispatcher $dispatcher,
        private MailContentRenderer $renderer,
        private ContactRulesReader $rules,
        private QueueBacklog $queue,
        private Transaction $transaction,
        private Clock $clock,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
    ) {
    }

    public function send(string $contactId, string $id, string $message, string $actorId, bool $quote = true): ContactReply
    {
        $this->validate($id, $message);
        $lock = $this->locks->createLock(SubmitContactRequest::LOCK, SubmitContactRequest::LOCK_TTL);
        $lock->acquire(true);

        try {
            return $this->transaction->runWriting(function () use ($contactId, $id, $message, $actorId, $quote): ContactReply {
                $contact = $this->contact($contactId, true);
                $mail = $this->mail->request($contact, $id, $message, $quote);
                $body = $message . ($quote ? "\n\n" . $mail->fields['quote'] : '');
                $existing = $this->replies->get($id);

                if ($existing instanceof ContactReply) {
                    $legacyBody = $message . ($quote ? "\n\n" . ContactReplyMail::quoted($contact->message) : '');

                    if ($existing->contactId !== $contactId || (null !== $existing->answer ? ($existing->answer !== $message || $existing->quoted !== $quote) : $existing->message !== $legacyBody)) {
                        throw new Rejected(Rejection::VersionConflict);
                    }

                    return $existing;
                }
                $rules = ($this->rules)() ?? throw new \LogicException('The site settings row is missing.');

                if ($this->queue->queued() >= $rules->queueMax) {
                    throw new Rejected(Rejection::RateLimited, BudgetCheck::RETRY_AFTER);
                }
                $reply = new ContactReply($id, $contactId, $mail->fields['subject'], $body, $this->clock->now(), $actorId, answer: $message, quoted: $quote);
                $this->replies->add($reply);
                $this->dispatcher->dispatch($mail);

                return $reply;
            });
        } finally {
            $lock->release();
        }
    }

    /** @return array{subject:string, html:string, text:string} */
    public function preview(string $contactId, string $id, string $message, bool $quote = true): array
    {
        $this->validate($id, $message);

        return $this->renderer->render($this->mail->request($this->contact($contactId), $id, $message, $quote));
    }

    private function contact(string $id, bool $writing = false): ContactRequest
    {
        $contact = ($writing ? $this->requests->getForMutation($id) : $this->requests->get($id)) ?? throw new UnknownContactRequest();

        if (ContactRequestStatus::Trash === $contact->status()) {
            throw new Rejected(Rejection::StateConflict);
        }

        if (ContactRequestStatus::Spam === $contact->status()) {
            throw new Rejected(Rejection::ContactSpam);
        }

        return $contact;
    }

    private function validate(string $id, string $message): void
    {
        if (36 !== \strlen($id) || !Uuid::isValid($id) || strtolower($id) !== $id || !mb_check_encoding($message, 'UTF-8') || '' === trim($message) || mb_strlen($message) > self::MAX_MESSAGE || 1 === preg_match('/[\x00-\x08\x0b\x0c\x0e-\x1f]/', $message)) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'message', 'code' => 'invalid']]);
        }
    }
}
