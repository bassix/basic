<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Presentation\Web;

use App\Core\Newsletter\Application\UnsubscribeSubscriber;
use App\Core\Shared\Application\SensitiveRoutePaths;
use App\Core\Site\Application\SiteBrandReader;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;

/**
 * The target of `List-Unsubscribe` (RFC 2369, RFC 8058, R-30-15): mail clients and providers `POST`
 * `List-Unsubscribe=One-Click` here, without a session, cookie or form token, and the answer is always the same 200 for a
 * valid, an unknown and an already used token. A `GET` (a person following the link, a scanner, a prefetcher) changes
 * nothing: it leads to the page of the site's default language, where a button asks first. Every answer is `no-store`,
 * `noindex` and `no-referrer`, so the token in the address never travels further.
 */
final readonly class NewsletterUnsubscribeController
{
    public function __construct(private UnsubscribeSubscriber $unsubscribe, private SiteBrandReader $brand)
    {
    }

    #[Route(SensitiveRoutePaths::NEWSLETTER_TOKEN_PREFIXES['unsubscribe'] . '{token}', name: 'newsletter_unsubscribe_one_click', requirements: ['token' => '[^/]{1,100}'], methods: ['POST'])]
    public function oneClick(Request $request, string $token): Response
    {
        if ('One-Click' !== $request->request->get('List-Unsubscribe')) {
            return $this->secure(new Response('Bad request', Response::HTTP_BAD_REQUEST, ['Content-Type' => 'text/plain; charset=utf-8']));
        }
        ($this->unsubscribe)($token);

        return $this->secure(new Response('You are unsubscribed.', Response::HTTP_OK, ['Content-Type' => 'text/plain; charset=utf-8']));
    }

    #[Route(SensitiveRoutePaths::NEWSLETTER_TOKEN_PREFIXES['unsubscribe'] . '{token}', name: 'newsletter_unsubscribe_page', requirements: ['token' => '[^/]{1,100}'], methods: ['GET'])]
    public function page(string $token): Response
    {
        $brand = ($this->brand)() ?? throw new \LogicException('The site settings row is missing; run the seed.');

        $location = '/' . $brand->defaultLocale
            . SensitiveRoutePaths::NEWSLETTER_TOKEN_PREFIXES['unsubscribe'] . rawurlencode($token);

        return $this->secure(new Response('', Response::HTTP_SEE_OTHER, ['Location' => $location]));
    }

    private function secure(Response $response): Response
    {
        $response->headers->set('Cache-Control', 'no-store');
        $response->headers->set('Referrer-Policy', 'no-referrer');
        $response->headers->set('X-Robots-Tag', 'noindex');

        return $response;
    }
}
