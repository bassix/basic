<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Api;

use App\Core\Media\Application\MediaStorageBusy;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\HttpKernel\Event\ExceptionEvent;
use Symfony\Component\HttpKernel\KernelEvents;

/**
 * Pages, articles, categories and uploads share the write lock of the media storage. Whichever of them a backup keeps waiting
 * answers 503 `storage_busy` with `Retry-After` (#2095). Runs before the logging of the kernel, which knows a rejection is no fault.
 */
#[AsEventListener(event: KernelEvents::EXCEPTION, priority: 10)]
final readonly class MediaStorageBusyListener
{
    public function __invoke(ExceptionEvent $event): void
    {
        for ($cause = $event->getThrowable(); $cause instanceof \Throwable; $cause = $cause->getPrevious()) {
            if ($cause instanceof MediaStorageBusy) {
                $event->setThrowable(new Rejected(Rejection::StorageBusy, MediaStorageBusy::RETRY_AFTER, $cause));

                return;
            }
        }
    }
}
