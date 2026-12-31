<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure;

use App\Core\Shared\Application\ModuleGate;
use Psr\Log\LoggerInterface;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\Middleware\MiddlewareInterface;
use Symfony\Component\Messenger\Middleware\StackInterface;
use Symfony\Component\Scheduler\Event\PreRunEvent;
use Symfony\Component\Scheduler\Messenger\ServiceCallMessage;

final readonly class ModuleJobGate implements MiddlewareInterface
{
    public function __construct(private ModuleGate $modules, private LoggerInterface $logger)
    {
    }

    #[AsEventListener]
    public function beforeRun(PreRunEvent $event): void
    {
        if (null !== $this->inactiveOwner($event->getMessage())) {
            $event->shouldCancel(true);
        }
    }

    #[\Override]
    public function handle(Envelope $envelope, StackInterface $stack): Envelope
    {
        $message = $envelope->getMessage();
        $owner = $this->inactiveOwner($message);

        if (null === $owner) {
            return $stack->next()->handle($envelope, $stack);
        }
        // Returning normally acknowledges queued work without forwarding it to a handler or retry transport.
        $this->logger->notice('Module message skipped.', ['class' => $message::class, 'module' => $owner]);

        return $envelope;
    }

    private function inactiveOwner(object $message): ?string
    {
        return $this->modules->inactiveJobOwner($message instanceof ServiceCallMessage ? $message->getServiceId() : $message::class);
    }
}
