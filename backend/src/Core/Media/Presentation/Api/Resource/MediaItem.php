<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Media\Presentation\Api\MediaUploadState;

#[ApiResource(operations: [
    new Post(
        uriTemplate: '/admin/media',
        inputFormats: ['multipart' => ['multipart/form-data']],
        defaults: ['_action' => 'media.upload', '_fresh_password' => false],
        stateless: false,
        status: 202,
        openapi: new Operation(responses: ['409' => new Response('Opt-in duplicateAction=detect may return media_duplicate: duplicate contains id, filename, version and canReplace for one readable item. Keep both requires duplicateAction=keep_both and a stable operationId. Replace requires duplicateAction=replace, replaceId, version, a stable operationId and media.update on that asset. Stale versions or pending processing return version_conflict.')], summary: 'Queues one image, or stores one document (PDF, tar.gz or ZIP) as ready. Requires the exact site Origin and X-Requested-With: XMLHttpRequest.', requestBody: new RequestBody('One JPEG, PNG, WebP, PDF, tar.gz or ZIP (20 MiB maximum). Identical content creates a new asset by default. Use duplicateAction=detect for readable duplicate candidates. Replacement requires duplicateAction=replace, replaceId, version, a stable operationId and media.update. The id, references and editorial metadata stay. The worker activates image replacements. A document must keep its format. The previous download stays public until explicit release or withdrawal. Previously published addresses redirect to the current release.', new \ArrayObject(['multipart/form-data' => ['schema' => ['type' => 'object', 'required' => ['file'], 'properties' => ['file' => ['type' => 'string', 'format' => 'binary'], 'folderId' => ['type' => 'string', 'format' => 'uuid'], 'operationId' => ['type' => 'string', 'format' => 'uuid'], 'replaceId' => ['type' => 'string', 'format' => 'uuid'], 'version' => ['type' => 'integer', 'minimum' => 1], 'duplicateAction' => ['type' => 'string', 'enum' => ['detect', 'keep_both', 'replace']]]]]]), true)),
        read: false,
        deserialize: false,
        validate: false,
        processor: MediaUploadState::class,
    ),
], normalizationContext: ['skip_null_values' => false, 'preserve_empty_objects' => true])]
final readonly class MediaItem
{
    public object $alt;
    public object $title;
    public object $caption;

    /**
     * @param list<array{name: string, mime: string, width: int, height: int, bytes: int, url: string}> $variants
     * @param array<string, string>                                                                     $alt
     * @param array<string, string>                                                                     $title
     * @param array<string, string>                                                                     $caption
     * @param array{code: string}|null                                                                  $error
     * @param array{status: string, attempts: int, error: ?string, retryAt: int}|null                   $regeneration
     */
    public function __construct(public string $id, public string $kind, public int $width, public int $height, public array $variants, array $alt, array $title, public int $version, public ?string $key, public string $status, public ?array $error = null, array $caption = [], public ?string $filename = null, public ?int $originalBytes = null, public ?string $mime = null, public ?string $uploadedAt = null, public ?string $folderId = null, public string $releaseState = 'protected', public int $releaseRevision = 0, public ?string $publicUrl = null, public ?string $originalUrl = null, public bool $releaseCurrent = false, public ?array $regeneration = null, public bool $trashed = false, public ?string $formerFolderName = null, public ?string $publicName = null, public ?string $publicNameSuggestion = null, public ?string $origin = null)
    {
        $this->alt = (object) $alt;
        $this->title = (object) $title;
        $this->caption = (object) $caption;
    }
}
