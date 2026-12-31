<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Presentation\Api;

use App\Core\Newsletter\Application\ManageLists;
use App\Core\Shared\Application\JsonBody;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Attribute\AsController;
use Symfony\Component\Routing\Attribute\Route;

/**
 * The Lists tab of the admin (R-30-20, R-30-21): lists and segments. Reading needs `newsletter.subscribers.read`, changing
 * `newsletter.subscribers.write`; both are administrators only, so editorial staff and the contact service get 403 without data,
 * counts included. Responses are `no-store`.
 */
#[AsController]
final readonly class NewsletterListController
{
    private const string ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

    public function __construct(private ManageLists $lists, private Security $security)
    {
    }

    #[Route('/api/admin/newsletter/lists', name: 'newsletter_list_overview', defaults: ['_action' => 'newsletter.subscribers.read'], methods: ['GET'])]
    public function overview(): JsonResponse
    {
        return $this->json($this->lists->overview());
    }

    /** The body is `{"key": "news", "names": {"en": "News"}, "public": true}`. */
    #[Route('/api/admin/newsletter/lists', name: 'newsletter_list_create', defaults: ['_action' => 'newsletter.subscribers.write', '_fresh_password' => false], methods: ['POST'])]
    public function create(Request $request): JsonResponse
    {
        return $this->json($this->lists->saveList(null, JsonBody::object($request, 8192, requireJson: true), $this->actor()), Response::HTTP_CREATED);
    }

    #[Route('/api/admin/newsletter/lists/{id}', name: 'newsletter_list_update', requirements: ['id' => self::ID], defaults: ['_action' => 'newsletter.subscribers.write', '_fresh_password' => false], methods: ['PUT'])]
    public function update(Request $request, string $id): JsonResponse
    {
        return $this->json($this->lists->saveList($id, JsonBody::object($request, 8192, requireJson: true), $this->actor()));
    }

    #[Route('/api/admin/newsletter/lists/{id}', name: 'newsletter_list_delete', requirements: ['id' => self::ID], defaults: ['_action' => 'newsletter.subscribers.write', '_fresh_password' => true], methods: ['DELETE'])]
    public function delete(string $id): Response
    {
        $this->lists->deleteList($id, $this->actor());

        return new Response('', Response::HTTP_NO_CONTENT, ['Cache-Control' => 'no-store']);
    }

    /** The body is `{"name": "German readers", "criteria": {"locale": "de", "list": "<id>", "source": "form", "from": "2026-01-01", "to": "2026-06-30"}}`. */
    #[Route('/api/admin/newsletter/segments', name: 'newsletter_segment_create', defaults: ['_action' => 'newsletter.subscribers.write', '_fresh_password' => false], methods: ['POST'])]
    public function createSegment(Request $request): JsonResponse
    {
        return $this->json($this->lists->saveSegment(null, JsonBody::object($request, 8192, requireJson: true), $this->actor()), Response::HTTP_CREATED);
    }

    #[Route('/api/admin/newsletter/segments/{id}', name: 'newsletter_segment_update', requirements: ['id' => self::ID], defaults: ['_action' => 'newsletter.subscribers.write', '_fresh_password' => false], methods: ['PUT'])]
    public function updateSegment(Request $request, string $id): JsonResponse
    {
        return $this->json($this->lists->saveSegment($id, JsonBody::object($request, 8192, requireJson: true), $this->actor()));
    }

    #[Route('/api/admin/newsletter/segments/{id}', name: 'newsletter_segment_delete', requirements: ['id' => self::ID], defaults: ['_action' => 'newsletter.subscribers.write', '_fresh_password' => true], methods: ['DELETE'])]
    public function deleteSegment(string $id): Response
    {
        $this->lists->deleteSegment($id, $this->actor());

        return new Response('', Response::HTTP_NO_CONTENT, ['Cache-Control' => 'no-store']);
    }

    private function actor(): string
    {
        return $this->security->getUser()?->getUserIdentifier() ?? 'unknown';
    }

    /** @param array<array-key, mixed> $data */
    private function json(array $data, int $status = Response::HTTP_OK): JsonResponse
    {
        return new JsonResponse($data, $status, ['Cache-Control' => 'no-store']);
    }
}
