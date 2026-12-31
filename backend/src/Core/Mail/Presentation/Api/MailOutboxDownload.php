<?php

declare(strict_types=1);

namespace App\Core\Mail\Presentation\Api;

use App\Core\Mail\Application\BusinessMailKinds;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailSnapshotStore;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Attribute\AsController;
use Symfony\Component\Routing\Attribute\Route;

#[AsController]
final readonly class MailOutboxDownload
{
    public function __construct(private MailIntents $intents, private MailSnapshotStore $snapshots)
    {
    }

    #[Route('/api/admin/outbox/{id}/eml', name: 'mail_outbox_eml', requirements: ['id' => '[0-9a-fA-F-]{36}'], defaults: ['_action' => 'mail.outbox.manage'], methods: ['GET'])]
    public function __invoke(string $id): Response
    {
        $intent = $this->intents->get($id);

        if (null === $intent?->snapshotSha256() || !BusinessMailKinds::retainsContent($intent->occasion) || str_starts_with($intent->address, 'anonymized:')) {
            throw new Rejected(Rejection::StateConflict, violations: [['field' => 'content', 'code' => 'snapshot_unavailable']]);
        }

        try {
            $bytes = $this->snapshots->read($intent);
        } catch (\RuntimeException) {
            throw new Rejected(Rejection::StateConflict, violations: [['field' => 'content', 'code' => 'snapshot_unavailable']]);
        }

        return new Response($bytes, Response::HTTP_OK, [
            'Content-Type'           => 'message/rfc822',
            'Content-Disposition'    => 'attachment; filename="' . $id . '.eml"',
            'Cache-Control'          => 'no-store',
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }
}
