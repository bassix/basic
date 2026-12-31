<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api;

use App\Core\Contact\Application\ContactAttachmentDelivery;
use App\Core\Contact\Application\ContactAttachmentTypes;
use App\Core\Contact\Application\UnknownContactRequest;
use Symfony\Component\HttpFoundation\BinaryFileResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\ResponseHeaderBag;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Routing\Attribute\Route;

/**
 * The only way to the bytes of an attachment (#1027): for staff who may read contact requests (`contact.read`, enforced
 * by the action matrix before this runs), as a download that is never rendered. The headers are those of a media document
 * (R-95-44): `attachment`, no content sniffing, and a policy that allows nothing. An attachment that does not belong to the
 * request of the URL is as unknown as a missing one.
 */
final readonly class ContactAttachmentDownload
{
    public function __construct(private ContactAttachmentDelivery $delivery)
    {
    }

    #[Route('/api/admin/contact-requests/{id}/attachments/{attachmentId}', name: 'contact_attachment_download', requirements: ['id' => '[a-f0-9-]{36}', 'attachmentId' => '[a-f0-9-]{36}'], defaults: ['_action' => 'contact.read'], methods: ['GET', 'HEAD'])]
    public function __invoke(Request $request, string $id, string $attachmentId): BinaryFileResponse
    {
        try {
            $file = $this->delivery->file($id, $attachmentId);
        } catch (UnknownContactRequest) {
            throw new NotFoundHttpException();
        }
        $response = new BinaryFileResponse($file->path, public: false, autoLastModified: false);
        $response->headers->set('Content-Type', $file->mime);
        $response->headers->set('X-Content-Type-Options', 'nosniff');
        $response->headers->set('Content-Security-Policy', "default-src 'none'; sandbox");
        $response->headers->set('Cache-Control', 'private, no-store');
        $response->setContentDisposition(ResponseHeaderBag::DISPOSITION_ATTACHMENT, $file->name, $this->fallback($file->name, $file->mime));

        return $response;
    }

    /** The ASCII name old clients read; the sanitized original travels in `filename*`. */
    private function fallback(string $name, string $mime): string
    {
        $ascii = trim((string) preg_replace('/[^A-Za-z0-9._-]+/', '_', $name), '._-');

        return '' === $ascii ? 'attachment.' . ContactAttachmentTypes::extensionOf($mime) : $ascii;
    }
}
