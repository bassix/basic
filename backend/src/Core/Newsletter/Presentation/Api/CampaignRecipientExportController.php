<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Presentation\Api;

use App\Core\Newsletter\Application\CampaignRecipientExport;
use App\Core\Newsletter\Application\CampaignRecipientQuery;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Attribute\AsController;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Routing\Attribute\Route;

#[AsController]
final readonly class CampaignRecipientExportController
{
    private const string ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

    public function __construct(private CampaignRecipientExport $export, private Security $security)
    {
    }

    #[Route('/api/admin/newsletter/campaigns/{id}/recipients/export.csv', name: 'newsletter_campaign_recipient_export', requirements: ['id' => self::ID], defaults: ['_action' => 'newsletter.export'], methods: ['GET'])]
    public function campaign(Request $request, string $id): Response
    {
        return $this->download($request, $id, 'campaign', ['newsletter.campaigns.send']);
    }

    #[Route('/api/admin/outbox/{id}/recipients/export.csv', name: 'outbox_campaign_recipient_export', requirements: ['id' => self::ID], defaults: ['_action' => 'newsletter.export'], methods: ['GET'])]
    public function outbox(Request $request, string $id): Response
    {
        return $this->download($request, $id, 'outbox', ['mail.outbox.read', 'mail.outbox.manage']);
    }

    /** @param list<string> $actions */
    private function download(Request $request, string $id, string $door, array $actions): Response
    {
        foreach (['newsletter.export', 'newsletter.subscribers.read', ...$actions] as $action) {
            if (!$this->security->isGranted($action)) {
                throw new AccessDeniedHttpException();
            }
        }

        try {
            $query = CampaignRecipientQuery::fromParameters($request->query->all());
        } catch (\InvalidArgumentException) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'query', 'code' => 'invalid']]);
        }
        $body = $this->export->csv($id, $query, $door, $this->security->getUser()?->getUserIdentifier() ?? 'unknown') ?? throw new NotFoundHttpException();

        return new Response($body, headers: ['Cache-Control' => 'no-store', 'Content-Type' => 'text/csv; charset=UTF-8', 'Content-Disposition' => 'attachment; filename="campaign-recipients.csv"']);
    }
}
