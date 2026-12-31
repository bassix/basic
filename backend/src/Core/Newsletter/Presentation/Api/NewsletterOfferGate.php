<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Presentation\Api;

use App\Core\Shared\Application\NewsletterAvailability;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\HttpKernel\Event\RequestEvent;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\HttpKernel\KernelEvents;

/** Refuse new public intake before routing or body parsing; existing token holders keep their privacy actions. */
#[AsEventListener(event: KernelEvents::REQUEST, priority: 63)]
final readonly class NewsletterOfferGate
{
    public function __construct(private NewsletterAvailability $availability)
    {
    }

    public function __invoke(RequestEvent $event): void
    {
        if (!$event->isMainRequest()) {
            return;
        }
        $request = $event->getRequest();
        $path = rawurldecode($request->getPathInfo());
        $intake = ('/api/newsletter/subscribe' === $path && $request->isMethod('POST'))
            || ('/api/newsletter/lists' === $path && ($request->isMethod('GET') || $request->isMethod('HEAD')));

        if ($intake && !$this->availability->canSend()) {
            throw new NotFoundHttpException();
        }
    }
}
