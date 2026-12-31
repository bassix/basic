<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Presentation\Api;

use App\Core\Newsletter\Application\CampaignFailures;
use App\Core\Newsletter\Application\CampaignOutboxRows;
use App\Core\Newsletter\Application\CampaignViews;
use App\Core\Newsletter\Application\RunCampaign;
use App\Core\Newsletter\Application\TestCampaign;
use App\Core\Newsletter\Application\WriteCampaign;
use App\Core\Shared\Application\JsonBody;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Attribute\AsController;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;

/**
 * The campaigns of the admin (R-30-30 to R-30-36). Reading, drafting, previewing and test sending belong to
 * administrators and editorial staff (`newsletter.campaigns.read`, `.write`); scheduling, the audience count, pause, resume
 * and cancel only to administrators (`newsletter.campaigns.send`, decision 5). Editorial staff see no recipient count
 * and no sending counters. The action guard answers 403 before this code runs; responses are `no-store`.
 */
#[AsController]
final readonly class NewsletterCampaignController
{
    private const string ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

    /** Seven languages at the body limit, with room for the JSON. */
    private const int MAX_BYTES = 800000;

    public function __construct(
        private CampaignViews $views,
        private WriteCampaign $write,
        private RunCampaign $run,
        private TestCampaign $test,
        private CampaignFailures $failures,
        private AuthorizationCheckerInterface $authorization,
        private Security $security,
        private CampaignOutboxRows $recipientRows,
    ) {
    }

    #[Route('/api/admin/newsletter/campaigns', name: 'newsletter_campaign_list', defaults: ['_action' => 'newsletter.campaigns.read'], methods: ['GET'])]
    public function list(Request $request): JsonResponse
    {
        $page = $this->number($request, 'page', 1);
        $limit = max(1, min(50, $this->number($request, 'limit', 25)));
        $result = $this->views->page($page, $limit);

        return $this->json([
            'items' => array_map($this->view(...), $result['items']),
            'total' => $result['total'], 'page' => $page, 'pages' => max(1, (int) ceil($result['total'] / $limit)),
        ]);
    }

    #[Route('/api/admin/newsletter/campaigns', name: 'newsletter_campaign_create', defaults: ['_action' => 'newsletter.campaigns.write', '_fresh_password' => false], methods: ['POST'])]
    public function create(Request $request): JsonResponse
    {
        return $this->json($this->detail($this->write->create($this->body($request), $this->actor())), Response::HTTP_CREATED);
    }

    #[Route('/api/admin/newsletter/campaigns/preview', name: 'newsletter_campaign_preview', defaults: ['_action' => 'newsletter.campaigns.write', '_fresh_password' => false], methods: ['POST'])]
    public function preview(Request $request): JsonResponse
    {
        return $this->json($this->test->preview(JsonBody::object($request, self::MAX_BYTES, requireJson: true)));
    }

    #[Route('/api/admin/newsletter/campaigns/test-recipients', name: 'newsletter_campaign_test_recipients', defaults: ['_action' => 'newsletter.campaigns.write'], methods: ['GET'])]
    public function testRecipients(): JsonResponse
    {
        return $this->json(['recipients' => $this->test->recipients(), 'max' => TestCampaign::MAX_RECIPIENTS]);
    }

    #[Route('/api/admin/newsletter/campaigns/{id}', name: 'newsletter_campaign_detail', requirements: ['id' => self::ID], defaults: ['_action' => 'newsletter.campaigns.read'], methods: ['GET'])]
    public function detailOf(string $id): JsonResponse
    {
        return $this->json($this->detail($id));
    }

    #[Route('/api/admin/newsletter/campaigns/{id}', name: 'newsletter_campaign_update', requirements: ['id' => self::ID], defaults: ['_action' => 'newsletter.campaigns.write', '_fresh_password' => false], methods: ['PUT'])]
    public function update(Request $request, string $id): JsonResponse
    {
        $this->find($id);

        return $this->json($this->detail($this->write->update($id, $this->body($request), $this->actor())));
    }

    #[Route('/api/admin/newsletter/campaigns/{id}/duplicate', name: 'newsletter_campaign_duplicate', requirements: ['id' => self::ID], defaults: ['_action' => 'newsletter.campaigns.write', '_fresh_password' => false], methods: ['POST'])]
    public function duplicate(string $id): JsonResponse
    {
        $this->find($id);

        return $this->json($this->detail($this->write->duplicate($id, $this->actor())), Response::HTTP_CREATED);
    }

    /** The body is `{locale, recipients, nameVariant?}`; the synthetic name defaults to "sample". */
    #[Route('/api/admin/newsletter/campaigns/{id}/test', name: 'newsletter_campaign_test', requirements: ['id' => self::ID], defaults: ['_action' => 'newsletter.campaigns.write', '_fresh_password' => false], methods: ['POST'])]
    public function sendTest(Request $request, string $id): JsonResponse
    {
        $this->find($id);
        $body = JsonBody::object($request, 4096, requireJson: true);

        if (!\is_string($body['locale'] ?? null) || !\is_array($body['recipients'] ?? null) || [] !== array_diff(array_keys($body), ['locale', 'recipients', 'nameVariant']) || !array_is_list($body['recipients']) || [] !== array_filter($body['recipients'], static fn (mixed $address): bool => !\is_string($address))) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        return $this->json(['queued' => $this->test->send($id, $body['locale'], $body['recipients'], $this->actor(), \array_key_exists('nameVariant', $body) ? $body['nameVariant'] : 'sample')] + $this->detail($id));
    }

    #[Route('/api/admin/newsletter/campaigns/{id}/audience', name: 'newsletter_campaign_audience', requirements: ['id' => self::ID], defaults: ['_action' => 'newsletter.campaigns.send'], methods: ['GET'])]
    public function audience(string $id): JsonResponse
    {
        $this->find($id);

        return $this->json($this->run->audience($id));
    }

    /** The body is `{"scheduledAt": "<ISO 8601 with offset>", "expectedRecipients": <the count the administrator confirmed>}`. */
    #[Route('/api/admin/newsletter/campaigns/{id}/schedule', name: 'newsletter_campaign_schedule', requirements: ['id' => self::ID], defaults: ['_action' => 'newsletter.campaigns.send', '_fresh_password' => true], methods: ['POST'])]
    public function schedule(Request $request, string $id): JsonResponse
    {
        $this->find($id);
        $body = JsonBody::object($request, 4096, requireJson: true);

        if (!\is_int($body['expectedRecipients'] ?? null) || [] !== array_diff(array_keys($body), ['scheduledAt', 'expectedRecipients'])) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $value = $body['scheduledAt'] ?? null;
        $at = null;

        if (\is_string($value) && 1 === preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/D', $value)) {
            try {
                $at = new \DateTimeImmutable($value);
                $errors = \DateTimeImmutable::getLastErrors();

                if (false !== $errors && ($errors['warning_count'] > 0 || $errors['error_count'] > 0)) {
                    $at = null;
                }
            } catch (\DateMalformedStringException) {
                $at = null;
            }
        }

        if (!$at instanceof \DateTimeImmutable) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'scheduledAt', 'code' => 'invalid']]);
        }

        $this->run->schedule($id, $at->setTimezone(new \DateTimeZone('UTC')), $body['expectedRecipients'], $this->actor());

        return $this->json($this->detail($id));
    }

    #[Route('/api/admin/newsletter/campaigns/{id}/pause', name: 'newsletter_campaign_pause', requirements: ['id' => self::ID], defaults: ['_action' => 'newsletter.campaigns.send', '_fresh_password' => true], methods: ['POST'])]
    public function pause(string $id): JsonResponse
    {
        $this->find($id);

        $this->run->pause($id, $this->actor());

        return $this->json($this->detail($id));
    }

    #[Route('/api/admin/newsletter/campaigns/{id}/resume', name: 'newsletter_campaign_resume', requirements: ['id' => self::ID], defaults: ['_action' => 'newsletter.campaigns.send', '_fresh_password' => true], methods: ['POST'])]
    public function resume(string $id): JsonResponse
    {
        $this->find($id);

        $this->run->resume($id, $this->actor());

        return $this->json($this->detail($id));
    }

    #[Route('/api/admin/newsletter/campaigns/{id}/cancel', name: 'newsletter_campaign_cancel', requirements: ['id' => self::ID], defaults: ['_action' => 'newsletter.campaigns.send', '_fresh_password' => true], methods: ['POST'])]
    public function cancel(string $id): JsonResponse
    {
        $this->find($id);

        $this->run->cancel($id, $this->actor());

        return $this->json($this->detail($id));
    }

    #[Route('/api/admin/newsletter/campaigns/{id}/recipients', name: 'newsletter_campaign_recipients', requirements: ['id' => self::ID], defaults: ['_action' => 'newsletter.campaigns.send'], methods: ['GET'])]
    public function recipients(Request $request, string $id): JsonResponse
    {
        return $this->json($this->recipientPage($id, $request->query->all()));
    }

    #[Route('/api/admin/newsletter/campaigns/{id}/retry', name: 'newsletter_campaign_retry', requirements: ['id' => self::ID], defaults: ['_action' => 'newsletter.campaigns.send', '_fresh_password' => true], methods: ['POST'])]
    public function retry(string $id): JsonResponse
    {
        $this->find($id);

        return $this->json($this->failures->retry($id, $this->actor()) + $this->detail($id));
    }

    /** @param array<string,mixed> $query
     * @return array<string,mixed>
     */
    private function recipientPage(string $id, array $query): array
    {
        $subscriber = $this->authorization->isGranted('newsletter.subscribers.read');

        try {
            return $this->recipientRows->inspectRecipients($id, $query, ['address' => $subscriber, 'subscriber' => $subscriber, 'retry' => true, 'module' => true]) ?? throw new NotFoundHttpException();
        } catch (\InvalidArgumentException) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'query', 'code' => 'invalid']]);
        }
    }

    /**
     * The target names lists and segments, which is subscriber data: only an administrator may set it (editorial staff keep it unchanged by sending no `target`).
     *
     * @return array<array-key, mixed>
     */
    private function body(Request $request): array
    {
        $body = JsonBody::object($request, self::MAX_BYTES, requireJson: true);

        if (\array_key_exists('target', $body) && !$this->authorization->isGranted('newsletter.subscribers.read')) {
            throw new AccessDeniedHttpException();
        }

        // Open only the maps the campaign writer expects. In particular, keep target.lists untouched.
        if (($body['target'] ?? null) instanceof \stdClass) {
            $body['target'] = (array) $body['target'];
        }

        if (($body['content'] ?? null) instanceof \stdClass) {
            $body['content'] = array_map(static fn (mixed $version): mixed => $version instanceof \stdClass ? (array) $version : $version, (array) $body['content']);
        }

        return $body;
    }

    private function find(string $id): void
    {
        if (!$this->views->exists($id)) {
            throw new NotFoundHttpException();
        }
    }

    /** @return array<string, mixed> */
    private function detail(string $id): array
    {
        return $this->view($this->views->detailOf($id) ?? throw new NotFoundHttpException());
    }

    /**
     * Editorial staff draft and test but never see how many people a campaign reaches or how its sending went.
     *
     * @param array<string, mixed> $view
     *
     * @return array<string, mixed>
     */
    private function view(array $view): array
    {
        return $this->authorization->isGranted('newsletter.campaigns.send') ? $view : array_diff_key($view, ['counters' => 1, 'expectedRecipients' => 1, 'scheduledBy' => 1, 'target' => 1]);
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

    private function number(Request $request, string $field, int $default): int
    {
        $value = $request->query->all()[$field] ?? null;

        if (null === $value) {
            return $default;
        }

        if (!\is_string($value) || 1 !== preg_match('/^\d{1,6}$/D', $value) || (int) $value < 1) {
            throw new Rejected(Rejection::Validation, violations: [['field' => $field, 'code' => 'invalid']]);
        }

        return (int) $value;
    }
}
