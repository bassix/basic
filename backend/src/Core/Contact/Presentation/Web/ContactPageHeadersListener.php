<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Web;

use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\HttpKernel\Event\ResponseEvent;
use Symfony\Component\HttpKernel\KernelEvents;

/**
 * The security headers of R-95-33 on every answer of the no-JS adapter, the framework's 405 and error pages included:
 * the php locations of nginx add none. A rendered page brings its own CSP with the nonce of its `<style>`; every other
 * answer gets the closed policy, also in debug (the priority runs after ErrorListener::removeCspHeader). HSTS only on HTTPS in `prod` (R-94-02), never on the development `localhost`.
 */
#[AsEventListener(event: KernelEvents::RESPONSE, priority: -192)]
final readonly class ContactPageHeadersListener
{
    public const array PATHS = ['/contact', '/contact/thanks'];
    public const string CLOSED_CSP = "default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

    private const array HEADERS = [
        'X-Content-Type-Options'     => 'nosniff',
        'X-Frame-Options'            => 'DENY',
        'Referrer-Policy'            => 'strict-origin-when-cross-origin',
        'Permissions-Policy'         => 'camera=(), microphone=(), geolocation=()',
        'Cross-Origin-Opener-Policy' => 'same-origin',
    ];

    public function __construct(#[Autowire(param: 'kernel.environment')] private string $environment)
    {
    }

    public function __invoke(ResponseEvent $event): void
    {
        $request = $event->getRequest();

        if (!$event->isMainRequest() || !\in_array($request->getPathInfo(), self::PATHS, true)) {
            return;
        }
        $headers = $event->getResponse()->headers;
        $headers->add(self::HEADERS);
        $headers->set('Cache-Control', 'no-store');

        if (!$headers->has('Content-Security-Policy')) {
            $headers->set('Content-Security-Policy', self::CLOSED_CSP);
        }

        if ('prod' === $this->environment && $request->isSecure()) {
            $headers->set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
        }
    }
}
