<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Presentation\Api;

use App\Core\Newsletter\Application\PreferenceCentre;
use App\Core\Shared\Application\JsonBody;
use App\Core\Shared\Application\NewsletterAvailability;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Attribute\AsController;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Routing\Attribute\Route;

/**
 * The public side of lists (R-30-16, R-30-21): the public lists the sign-up form offers and the preference centre of one person.
 * The token travels in the JSON body, never in an address the proxy or an API log could record; no session, cookie or form token.
 * Every answer is `no-store`.
 */
#[AsController]
final readonly class NewsletterPreferencesController
{
    private const int MAX_BYTES = 4096;

    public function __construct(private PreferenceCentre $centre, private NewsletterAvailability $availability)
    {
    }

    #[Route('/api/newsletter/lists', name: 'newsletter_public_lists', methods: ['GET'])]
    public function publicLists(): JsonResponse
    {
        $available = $this->availability->canSend();

        return $this->json(['available' => $available, 'lists' => $available ? $this->centre->publicLists() : []]);
    }

    /** The body is `{"token": "<preference token>"}`; an unknown token is 404, an expired one 410 (`link_expired`). */
    #[Route('/api/newsletter/preferences/read', name: 'newsletter_preferences_read', methods: ['POST'])]
    public function read(Request $request): JsonResponse
    {
        $body = JsonBody::object($request, self::MAX_BYTES, requireJson: true);

        if (['token'] !== array_keys($body)) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        return $this->json($this->centre->show($body['token']) ?? throw new NotFoundHttpException());
    }

    /** The body holds token, locale, lists and optional name; omission preserves the name, null/blank removes it. 204 for valid and unknown tokens alike. */
    #[Route('/api/newsletter/preferences', name: 'newsletter_preferences_update', methods: ['POST'])]
    public function update(Request $request): Response
    {
        $body = JsonBody::object($request, self::MAX_BYTES, requireJson: true);
        $lists = $body['lists'] ?? null;

        if ([] !== array_diff(array_keys($body), ['token', 'locale', 'lists', 'name']) || !isset($body['token'], $body['locale']) || !\is_string($body['locale']) || !\is_array($lists) || !array_is_list($lists) || \count($lists) > 100 || [] !== array_filter($lists, static fn (mixed $id): bool => !\is_string($id))) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $this->centre->update($body['token'], $body['locale'], $lists, $body['name'] ?? null, array_key_exists('name', $body));

        return new Response('', Response::HTTP_NO_CONTENT, ['Cache-Control' => 'no-store']);
    }

    /** @param array<string, mixed> $data */
    private function json(array $data): JsonResponse
    {
        return new JsonResponse($data, Response::HTTP_OK, ['Cache-Control' => 'no-store', 'Referrer-Policy' => 'no-referrer', 'X-Robots-Tag' => 'noindex']);
    }
}
