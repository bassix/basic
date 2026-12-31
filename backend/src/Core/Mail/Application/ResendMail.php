<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Application\Transaction;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;

final readonly class ResendMail
{
    public function __construct(private MailIntents $intents, private MailResendSource $source, private MailResendDispatcher $dispatch, private Transaction $transaction, #[Autowire(service: 'app.limiter_lock_factory')] private LockFactory $locks)
    {
    }

    public function send(string $id, int $expectedSourceVersion): string
    {
        $lock = $this->locks->createLock(QueueBacklog::ADMISSION_LOCK, QueueBacklog::ADMISSION_LOCK_TTL);
        $lock->acquire(true);

        try {
            // Read the source, build its current content and commit its new intent before deletion can enter.
            return $this->transaction->runWriting(fn (): string => $this->admit($id, $expectedSourceVersion));
        } finally {
            $lock->release();
        }
    }

    private function admit(string $id, int $expectedSourceVersion): string
    {
        $original = $this->intents->get($id);

        if (!$original instanceof \App\Core\Mail\Domain\MailIntent || !BusinessMailKinds::retainsContent($original->occasion) || str_starts_with($original->address, 'anonymized:')) {
            throw new MailSourceVersionConflict('source_gone');
        }
        $reference = MailResendReference::fromIntent($original);
        $currentVersion = $this->source->sourceVersion($reference);

        if (null === $currentVersion) {
            throw new MailSourceVersionConflict('source_gone');
        }

        if ($expectedSourceVersion !== $currentVersion) {
            throw new MailSourceVersionConflict('source_changed');
        }
        $request = $this->source->requestFor($reference, $expectedSourceVersion);

        if (!$request instanceof \App\Core\Shared\Application\NotificationRequest || $request->occasion !== $original->occasion || $request->role !== $original->role || $request->recordId !== $original->recordId) {
            throw new MailSourceVersionConflict('source_gone');
        }

        return $this->dispatch->dispatchResend($request, $original);
    }
}
