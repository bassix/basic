<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api;

use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\HttpKernel\Event\ResponseEvent;
use Symfony\Component\HttpKernel\KernelEvents;

/** The v4 navigation read's non-production measurement, matching the public page timing contract. */
#[AsEventListener(event: KernelEvents::RESPONSE)]
final readonly class NavigationTiming
{
    public function __construct(#[Autowire('%kernel.environment%')] private string $environment)
    {
    }
    public function __invoke(ResponseEvent $event): void
    {
        $started = $event->getRequest()->attributes->get('_content_navigation_started');

        if ($event->isMainRequest() && 'prod' !== $this->environment && is_int($started) && $event->getResponse()->isSuccessful()) {
            $roots = $event->getRequest()->attributes->get('_content_navigation_roots');
            $timing = 'navigation;dur=' . number_format((hrtime(true) - $started) / 1_000_000, 2, '.', '');

            if (\is_array($roots) && 2 === \count($roots) && isset($roots[0], $roots[1])
                && (\is_int($roots[0]) || \is_float($roots[0])) && (\is_int($roots[1]) || \is_float($roots[1]))
            ) {
                $timing .= ', navigation-main;dur=' . number_format($roots[0], 2, '.', '') . ', navigation-footer;dur=' . number_format($roots[1], 2, '.', '');
            }
            $event->getResponse()->headers->set('Server-Timing', $timing);
        }
    }
}
