<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Presentation\Api;

use App\Core\Newsletter\Application\BulkSubscriberLists;
use App\Core\Newsletter\Application\ImportSubscribers;
use App\Core\Newsletter\Application\ManageSubscribers;
use App\Core\Newsletter\Application\SignupProtection;
use App\Core\Newsletter\Application\SubscriberAccess;
use App\Core\Newsletter\Application\SubscriberDirectory;
use App\Core\Newsletter\Application\SubscriberFilter;
use App\Core\Shared\Application\CustomerFilters;
use App\Core\Shared\Application\JsonBody;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpFoundation\StreamedResponse;
use Symfony\Component\HttpKernel\Attribute\AsController;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;

/**
 * The subscriber management of the admin (R-30-20 to R-30-25). Every route names its own action in `_action`, which the
 * action guard checks before this code runs: staff without it get 403 with no data, for the list, the counts and every
 * single record alike. Query values are checked and never echoed; responses are `no-store`.
 */
#[AsController]
final readonly class NewsletterAdminController
{
    private const string ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

    public function __construct(
        private SubscriberDirectory $directory,
        private SignupProtection $signupProtection,
        private SubscriberAccess $access,
        private ImportSubscribers $import,
        private ManageSubscribers $manage,
        private BulkSubscriberLists $bulkLists,
        private AuthorizationCheckerInterface $authorization,
        private Security $security,
        private CustomerFilters $customers,
    ) {
    }

    #[Route('/api/admin/newsletter/signup-protection', name: 'newsletter_admin_signup_protection', defaults: ['_action' => 'newsletter.subscribers.read'], methods: ['GET'])]
    public function signupProtection(): JsonResponse
    {
        return $this->json(($this->signupProtection)());
    }

    #[Route('/api/admin/newsletter/subscribers', name: 'newsletter_admin_list', defaults: ['_action' => 'newsletter.subscribers.read'], methods: ['GET'])]
    public function list(Request $request): JsonResponse
    {
        $query = $request->query->all();
        $limit = max(1, min(SubscriberDirectory::MAX_LIMIT, $this->number($query, 'limit', SubscriberDirectory::DEFAULT_LIMIT)));
        $page = max(1, $this->number($query, 'page', 1));
        $result = $this->directory->page($this->filter($query), $page, $limit);

        return $this->json($result + ['page' => $page, 'pages' => max(1, (int) ceil($result['total'] / $limit))]);
    }

    #[Route('/api/admin/newsletter/subscribers/{id}', name: 'newsletter_admin_detail', requirements: ['id' => self::ID], defaults: ['_action' => 'newsletter.subscribers.read'], methods: ['GET'])]
    public function detail(string $id): JsonResponse
    {
        return $this->json($this->access->of($id) ?? throw new NotFoundHttpException());
    }

    /** The body is `{"email": "<address>", "locale": "<language>", "lists": ["<list id>"]}`; the person starts `pending` and gets the confirmation mail through the newsletter quota. */
    #[Route('/api/admin/newsletter/subscribers', name: 'newsletter_admin_add', defaults: ['_action' => 'newsletter.subscribers.write', '_fresh_password' => false], methods: ['POST'])]
    public function add(Request $request): JsonResponse
    {
        return new JsonResponse($this->manage->add(JsonBody::object($request, 4096, requireJson: true), $this->actor()), Response::HTTP_CREATED, ['Cache-Control' => 'no-store']);
    }

    #[Route('/api/admin/newsletter/subscribers/bulk-lists', name: 'newsletter_admin_bulk_lists', defaults: ['_action' => 'newsletter.subscribers.write', '_fresh_password' => false], methods: ['POST'])]
    public function bulkLists(Request $request): JsonResponse
    {
        $body = JsonBody::object($request, 32768, requireJson: true);
        $filter = $body['filter'] ?? [];
        $filter = $filter instanceof \stdClass ? (array) $filter : $filter;

        if (!\is_array($filter) || [] !== array_diff(array_keys($filter), ['status', 'locale', 'source', 'from', 'to', 'search', 'list'])) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        return $this->json(($this->bulkLists)($body, $this->filter($filter), $this->actor()));
    }

    /** The body is `{"lists": ["<list id>"]}`: the memberships become exactly these. */
    #[Route('/api/admin/newsletter/subscribers/{id}/lists', name: 'newsletter_admin_lists', requirements: ['id' => self::ID], defaults: ['_action' => 'newsletter.subscribers.write', '_fresh_password' => false], methods: ['PUT'])]
    public function lists(Request $request, string $id): JsonResponse
    {
        $body = JsonBody::object($request, 8192, requireJson: true);

        if (['lists'] !== array_keys($body)) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        if (!$this->manage->setLists($id, $body['lists'], $this->actor())) {
            throw new NotFoundHttpException();
        }

        return $this->json($this->access->of($id) ?? throw new NotFoundHttpException());
    }

    /** The body is `{"reason": "<text>"}`. Idempotent. */
    #[Route('/api/admin/newsletter/subscribers/{id}/block', name: 'newsletter_admin_block', requirements: ['id' => self::ID], defaults: ['_action' => 'newsletter.subscribers.write', '_fresh_password' => false], methods: ['POST'])]
    public function block(Request $request, string $id): JsonResponse
    {
        $body = JsonBody::object($request, 4096, requireJson: true);

        if (['reason'] !== array_keys($body)) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        if (!$this->manage->block($id, $body['reason'], $this->actor())) {
            throw new NotFoundHttpException();
        }

        return $this->json($this->access->of($id) ?? throw new NotFoundHttpException());
    }

    #[Route('/api/admin/newsletter/subscribers/{id}/export', name: 'newsletter_admin_access_export', requirements: ['id' => self::ID], defaults: ['_action' => 'newsletter.export'], methods: ['GET'])]
    public function accessExport(string $id): JsonResponse
    {
        $response = $this->json($this->access->accessExport($id, $this->actor()) ?? throw new NotFoundHttpException());
        $response->headers->set('Content-Disposition', 'attachment; filename="subscriber-' . $id . '.json"');

        return $response;
    }

    #[Route('/api/admin/newsletter/subscribers/{id}', name: 'newsletter_admin_erase', requirements: ['id' => self::ID], defaults: ['_action' => 'newsletter.erase', '_fresh_password' => true], methods: ['DELETE'])]
    public function erase(string $id): Response
    {
        if (!$this->manage->delete($id, $this->actor())) {
            throw new NotFoundHttpException();
        }

        return new Response('', Response::HTTP_NO_CONTENT, ['Cache-Control' => 'no-store']);
    }

    #[Route('/api/admin/newsletter/subscribers/{id}/trash', name: 'newsletter_admin_trash', requirements: ['id' => self::ID], defaults: ['_action' => 'newsletter.subscribers.write', '_fresh_password' => false], methods: ['POST'])]
    public function trash(string $id): Response
    {
        if (!$this->manage->trash($id, $this->actor())) {
            throw new NotFoundHttpException();
        }

        return new Response('', Response::HTTP_NO_CONTENT, ['Cache-Control' => 'no-store']);
    }

    #[Route('/api/admin/newsletter/subscribers/{id}/restore', name: 'newsletter_admin_restore', requirements: ['id' => self::ID], defaults: ['_action' => 'newsletter.subscribers.write', '_fresh_password' => false], methods: ['POST'])]
    public function restore(string $id): Response
    {
        if (!$this->manage->restore($id, $this->actor())) {
            throw new NotFoundHttpException();
        }

        return new Response('', Response::HTTP_NO_CONTENT, ['Cache-Control' => 'no-store']);
    }

    #[Route('/api/admin/newsletter/export.csv', name: 'newsletter_admin_csv', defaults: ['_action' => 'newsletter.export'], methods: ['GET'])]
    public function csv(Request $request): StreamedResponse
    {
        $filter = $this->filter($request->query->all());
        $actor = $this->actor();

        return new StreamedResponse(function () use ($filter, $actor): void {
            foreach ($this->access->csv($filter, $actor) as $chunk) {
                echo $chunk;
            }
        }, Response::HTTP_OK, [
            'Content-Type'  => 'text/csv; charset=utf-8', 'Content-Disposition' => 'attachment; filename="newsletter-subscribers.csv"',
            'Cache-Control' => 'no-store', 'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    /** The body is `{"csv": "<text>", "mode": "pending"|"confirmed", "attestation": "<text>"}`; the answer is the report. */
    #[Route('/api/admin/newsletter/imports', name: 'newsletter_admin_import', defaults: ['_action' => 'newsletter.import', '_fresh_password' => false], methods: ['POST'])]
    public function import(Request $request): JsonResponse
    {
        try {
            $payload = JsonBody::object($request, ImportSubscribers::MAX_BYTES + 4096, ['csv', 'mode', 'attestation']);
        } catch (BadRequestHttpException) {
            throw new Rejected(Rejection::InvalidRequest);
        } catch (HttpException $error) {
            if (Response::HTTP_REQUEST_ENTITY_TOO_LARGE !== $error->getStatusCode()) {
                throw $error;
            }

            throw new Rejected(Rejection::Validation, previous: $error, violations: [['field' => 'csv', 'code' => 'too_large']]);
        }
        $mode = $payload['mode'] ?? 'pending';

        if (!\is_string($payload['csv'] ?? null) || !\in_array($mode, ['pending', 'confirmed'], true) || !\is_string($payload['attestation'] ?? '')) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        if ('confirmed' === $mode && !$this->authorization->isGranted('newsletter.import.confirmed')) {
            throw new AccessDeniedHttpException();
        }

        return $this->json(($this->import)($payload['csv'], 'confirmed' === $mode, $payload['attestation'] ?? '', $this->actor()));
    }

    private function actor(): string
    {
        return $this->security->getUser()?->getUserIdentifier() ?? 'unknown';
    }

    /** @param array<string, mixed> $data */
    private function json(array $data): JsonResponse
    {
        return new JsonResponse($data, Response::HTTP_OK, ['Cache-Control' => 'no-store']);
    }

    /** @param array<string, mixed> $query */
    private function filter(array $query): SubscriberFilter
    {
        $customer = $this->customers->read($query, ModuleRegistry::NEWSLETTER);
        $text = fn (string $field, string $pattern): ?string => match (true) {
            !isset($query[$field])                                                   => null,
            \is_string($query[$field]) && 1 === preg_match($pattern, $query[$field]) => $query[$field],
            default                                                                  => throw $this->invalid($field),
        };
        $status = $text('status', '/^[a-z]{1,12}$/D');

        if (null !== $status && !\in_array($status, SubscriberFilter::statuses(), true)) {
            throw $this->invalid('status');
        }
        $from = $this->day($query, 'from');
        $to = $this->day($query, 'to');

        if ($from instanceof \DateTimeImmutable && $to instanceof \DateTimeImmutable && $from >= $to) {
            throw $this->invalid('from');
        }

        return new SubscriberFilter($status, $text('locale', '/^[a-z]{2}(?:-[A-Z]{2})?$/D'), $text('source', '/^[a-z]{1,12}$/D'), $from, $to, $text('search', '/^[^\x00-\x1F\x7F]{1,' . SubscriberFilter::SEARCH_MAX . '}$/Du'), $text('list', '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D'), $customer);
    }

    /** @param array<string, mixed> $query */
    private function day(array $query, string $field): ?\DateTimeImmutable
    {
        $value = $query[$field] ?? null;

        if (null === $value) {
            return null;
        }
        $date = \is_string($value) ? \DateTimeImmutable::createFromFormat('!Y-m-d', $value, new \DateTimeZone('UTC')) : false;

        if (false === $date || $date->format('Y-m-d') !== $value) {
            throw $this->invalid($field);
        }

        return 'to' === $field ? $date->modify('+1 day') : $date;
    }

    /** @param array<string, mixed> $query */
    private function number(array $query, string $field, int $default): int
    {
        $value = $query[$field] ?? null;

        if (null === $value) {
            return $default;
        }

        if (!\is_string($value) || 1 !== preg_match('/^\d{1,6}$/D', $value)) {
            throw $this->invalid($field);
        }

        return (int) $value;
    }

    private function invalid(string $field): Rejected
    {
        return new Rejected(Rejection::Validation, violations: [['field' => $field, 'code' => 'invalid']]);
    }
}
