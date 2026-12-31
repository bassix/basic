<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Api;

use App\Core\Shared\Application\RequestArea;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Event\RequestEvent;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\KernelEvents;

/**
 * CSRF matrix of the session-bound API (R-95-38, 92 "Authentication"): every request to login, logout, `/api/me`,
 * `/api/invitations/accept`, `/api/invitations/check`, `/api/password/*`, `/api/admin/*` or the customer area `/api/customer/*` with a method other than GET, HEAD or OPTIONS needs a
 * JSON content type (`application/json`, or `application/merge-patch+json` for PATCH; both force a CORS preflight)
 * and an `Origin` of the site; `POST /api/telemetry` (the public usage statistics) is guarded the same way. POST /api/admin/media and, for the public form, POST /api/contact/attachments (#1027) accept multipart with X-Requested-With: XMLHttpRequest.
 * Everything else answers 403 here, before the router, the firewall and the
 * deserializer, so the body is never read.
 *
 * The site's origin is the one of `APP_PUBLIC_BASE_URL`. A second entry point of the same site (in development nginx's
 * own port next to the TLS proxy) is named explicitly in `APP_TRUSTED_ORIGINS`, a comma list of origins that is empty
 * in production. Only these exact origins pass: nothing is derived from the request, so another port, scheme or a
 * sibling subdomain never matches. The listener logs nothing and the problem response names no header value.
 */
#[AsEventListener(event: KernelEvents::REQUEST, priority: 40)]
final readonly class SameOriginMutationListener
{
    private const array SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS'];

    private const array JSON_TYPES = ['application/json', 'application/merge-patch+json'];

    private const string PATHS = '#^/api/(?:login|login/confirm|logout|invitations/(?:accept|check)|me|me/.*'
        . '|password/.*|admin|admin/.*|account|account/.*|contact/attachments|telemetry)$#Ds';

    /** @var list<string> */
    private array $trusted;

    public function __construct(
        private PublicOrigin $publicOrigin,
        #[Autowire(env: 'default::APP_TRUSTED_ORIGINS')]
        ?string $trustedOrigins = null,
    ) {
        $origins = array_map($this->trustedOrigin(...), explode(',', $trustedOrigins ?? ''));
        $this->trusted = array_values(array_filter($origins, is_string(...)));
    }

    public function __invoke(RequestEvent $event): void
    {
        $request = $event->getRequest();

        if (!$event->isMainRequest() || \in_array($request->getMethod(), self::SAFE_METHODS, true)) {
            return;
        }

        if (null === $this->publicOrigin->value) {
            throw new AccessDeniedHttpException('Mutation headers refused.');
        }

        // The customer area is covered as a whole, by the shared classification (plan 31, R-31-11, AK-31-10).
        if (1 !== preg_match(self::PATHS, rawurldecode($request->getPathInfo())) && !RequestArea::isCustomer($request->getPathInfo())) {
            return;
        }

        $upload = $request->isMethod('POST') && \in_array(rawurldecode($request->getPathInfo()), ['/api/admin/media', '/api/contact/attachments'], true);
        $content = $upload
            ? 'multipart/form-data' === strtolower(trim(explode(';', (string) $request->headers->get('Content-Type'), 2)[0])) && 'XMLHttpRequest' === $request->headers->get('X-Requested-With')
            : $this->isJson($request);

        if ($content && $this->isSameOrigin($request)) {
            return;
        }

        // Missing or malformed headers keep the generic denial, even when another header is foreign.
        $origin = $request->headers->all('origin');

        if (!$content || 1 !== \count($origin) || null === new PublicOrigin($origin[0])->value) {
            throw new AccessDeniedHttpException('Mutation headers refused.');
        }

        throw new OriginRefusedException($this->publicOrigin->value);
    }

    private function isJson(Request $request): bool
    {
        $type = strtolower(trim(explode(';', (string) $request->headers->get('Content-Type'), 2)[0]));

        return \in_array($type, self::JSON_TYPES, true);
    }

    private function isSameOrigin(Request $request): bool
    {
        $origin = $request->headers->get('Origin');

        return null !== $origin && ($origin === $this->publicOrigin->value
            || (null !== $this->trustedOrigin($origin) && \in_array(strtolower($origin), $this->trusted, true)));
    }

    /** The serialized origin `scheme://host[:port]` (default port omitted, lowercase) of an http(s) URL, or null. */
    private function trustedOrigin(string $url): ?string
    {
        $parts = parse_url(strtolower(trim($url)));

        if (!\is_array($parts) || !isset($parts['scheme'], $parts['host']) || !\in_array($parts['scheme'], ['http', 'https'], true)
            || isset($parts['user']) || isset($parts['pass']) || '' === $parts['host']) {
            return null;
        }

        $port = $parts['port'] ?? null;
        $default = 'https' === $parts['scheme'] ? 443 : 80;

        return $parts['scheme'] . '://' . $parts['host'] . (null === $port || $default === $port ? '' : ':' . $port);
    }
}
