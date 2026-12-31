<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Api;

use App\Core\Media\Application\DocumentCheck;
use App\Core\Media\Application\MediaDelivery;
use App\Core\Media\Application\MediaFile;
use App\Core\Media\Application\MediaPublicName;
use Symfony\Component\HttpFoundation\BinaryFileResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpFoundation\ResponseHeaderBag;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Routing\Attribute\Route;

final readonly class MediaBytes
{
    public function __construct(private MediaDelivery $delivery)
    {
    }

    /**
     * A released preview. The address without a name is the one of an image that has no name (#2596), as every image
     * released before names existed; once the image has a name, the plain address and every other name redirect to the
     * current one. The profile of the request stays in the target; which former
     * profile moves to another file is the answer of the delivery (R-35-30f).
     */
    #[Route('/media/{id}/{profile}/{width}.webp', name: 'media_public_preview', requirements: ['id' => '[a-f0-9-]{36}', 'profile' => 'v[12]-[a-f0-9]{64}', 'width' => '[1-9][0-9]{0,3}'], methods: ['GET', 'HEAD'])]
    #[Route('/media/{id}/{profile}/{name}-{width}.webp', name: 'media_public_named_preview', requirements: ['id' => '[a-f0-9-]{36}', 'profile' => 'v[12]-[a-f0-9]{64}', 'name' => MediaPublicName::ROUTE, 'width' => '[1-9][0-9]{0,3}'], methods: ['GET', 'HEAD'])]
    public function publicPreview(Request $request, string $id, string $profile, int $width): Response
    {
        $file = $this->delivery->preview($id, $profile, $width, true);

        return $this->moved($request, $file) ?? $this->respond($request, $file, true);
    }

    /**
     * A released document, download only. The name in the address carries no client text into the answer: the file name
     * of the download is the stored public name. `document` is the address of a document without a name.
     */
    #[Route('/media/{id}/{profile}/{name}.{extension}', name: 'media_public_document', requirements: ['id' => '[a-f0-9-]{36}', 'profile' => 'd1-[a-f0-9]{64}', 'name' => MediaPublicName::ROUTE, 'extension' => 'pdf|tgz|zip'], methods: ['GET', 'HEAD'])]
    public function publicDocument(Request $request, string $id, string $profile, string $extension): Response
    {
        $file = $this->delivery->publicDocument($id, $profile);

        if ((DocumentCheck::EXTENSIONS[$file->mime] ?? null) !== $extension) {
            throw new NotFoundHttpException();
        }

        return $this->moved($request, $file) ?? $this->respond($request, $file, true);
    }

    #[Route('/api/admin/media/{id}/preview/{profile}/{width}.webp', name: 'media_private_preview', requirements: ['id' => '[a-f0-9-]{36}', 'profile' => 'v[12]-[a-f0-9]{64}', 'width' => '[1-9][0-9]{0,3}'], defaults: ['_action' => 'media.read'], methods: ['GET', 'HEAD'])]
    public function privatePreview(Request $request, string $id, string $profile, int $width): BinaryFileResponse
    {
        return $this->respond($request, $this->delivery->preview($id, $profile, $width, false), false);
    }

    #[Route('/api/admin/media/{id}/original', name: 'media_original', requirements: ['id' => '[a-f0-9-]{36}'], defaults: ['_action' => 'media.read'], methods: ['GET', 'HEAD'])]
    public function original(Request $request, string $id): BinaryFileResponse
    {
        return $this->respond($request, $this->delivery->original($id), false);
    }

    /**
     * The answer to an address that is not the current one of these bytes: no name, an old name, a wrong name. It is
     * called only after the release check, so a medium that is not public answers 404 for every name, and before
     * `respond()`, so an old address never answers 304 to its validator. The redirect is permanent for search engines but
     * never reused unchecked: a name changed from A to B and back would otherwise loop in a browser that kept both.
     */
    private function moved(Request $request, MediaFile $file): ?Response
    {
        // The router matched the decoded path, so the decoded path is compared: an encoded current name is the current name.
        if (null === $file->address || rawurldecode($request->getPathInfo()) === $file->address) {
            return null;
        }

        return new Response('', Response::HTTP_MOVED_PERMANENTLY, ['Location' => $file->address, 'Cache-Control' => 'public, no-cache, must-revalidate', 'X-Content-Type-Options' => 'nosniff']);
    }

    private function respond(Request $request, MediaFile $file, bool $public): BinaryFileResponse
    {
        // Authorization and integrity have completed, including for HEAD and conditional requests.
        $response = new BinaryFileResponse($file->path, public: false, autoLastModified: false);
        $response->headers->set('Content-Type', $file->mime);
        $response->headers->set('X-Content-Type-Options', 'nosniff');
        $response->headers->set('Cache-Control', $public ? 'public, no-cache, must-revalidate' : 'private, no-store');

        if (null !== $file->filename) {
            // A download is never rendered: attachment, no content sniffing and a policy that allows nothing, so a
            // script or markup inside a document cannot run even if a client displays it (R-95-44).
            $response->setContentDisposition(ResponseHeaderBag::DISPOSITION_ATTACHMENT, $file->filename);
            $response->headers->set('Content-Security-Policy', "default-src 'none'; sandbox");
        }

        if ($public) {
            $response->setEtag(hash('sha256', $file->checksum . ':' . $file->revision));
            $response->isNotModified($request);
        }
        $response->prepare($request);
        // HttpFoundation 8.1 treats an open range starting beyond EOF as full 200.
        // Correct that case only after admission, and only when If-Range permits a range.
        $range = $request->headers->get('Range', '');

        if ($request->isMethod('GET') && 200 === $response->getStatusCode() && (!$request->headers->has('If-Range') || $request->headers->get('If-Range') === $response->getEtag()) && 1 === preg_match('/^bytes=(\\d+)-$/D', $range, $match) && (int) $match[1] >= $response->getFile()->getSize()) {
            $response->setStatusCode(416);
            $response->headers->set('Content-Range', 'bytes */' . $response->getFile()->getSize());
        }

        if ($response->getStatusCode() >= 400) {
            $response->headers->set('Cache-Control', 'private, no-store');
            $response->headers->set('Content-Length', '0');
            $response->headers->remove('ETag');
        }

        return $response;
    }
}
