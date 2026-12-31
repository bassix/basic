<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Api;

use ApiPlatform\OpenApi\Factory\OpenApiFactoryInterface;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use ApiPlatform\OpenApi\Model\PathItem;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use ApiPlatform\OpenApi\OpenApi;
use App\Core\Media\Application\DocumentCheck;
use App\Core\Media\Application\MediaPublicName;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;

/** The hand-written JSON responses need explicit schemas; the committed document remains a generated export. */
#[AsDecorator('api_platform.openapi.factory')]
final readonly class MediaOpenApiFactory implements OpenApiFactoryInterface
{
    public function __construct(#[AutowireDecorated] private OpenApiFactoryInterface $decorated)
    {
    }

    public function __invoke(array $context = []): OpenApi
    {
        $api = ($this->decorated)($context);
        $schemas = $api->getComponents()->getSchemas();

        if (!isset($schemas['MediaItem'], $schemas['BlogPost'], $schemas['BlogPage'])) {
            return $api;
        }
        $localized = ['type' => 'object', 'additionalProperties' => ['type' => 'string', 'maxLength' => 500]];
        $schemas['MediaUsages'] = ['type' => 'object', 'required' => ['items', 'revision'], 'properties' => [
            'items'    => ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['type', 'id', 'label', 'href'], 'properties' => [...array_fill_keys(['type', 'id', 'label'], ['type' => 'string']), 'href' => ['type' => ['string', 'null']]]]],
            'revision' => ['type' => 'string', 'pattern' => '^[a-f0-9]{64}$'],
        ]];
        $schemas['MediaInUse'] = ['allOf' => [['$ref' => '#/components/schemas/MediaUsages'], ['type' => 'object', 'required' => ['type', 'code', 'status'], 'properties' => ['type' => ['type' => 'string', 'enum' => ['in_use']], 'code' => ['type' => 'string', 'enum' => ['in_use']], 'status' => ['type' => 'integer', 'enum' => [409]]]]]];
        $schemas['MediaLifecycle'] = ['type' => 'object', 'additionalProperties' => false, 'required' => ['id', 'version', 'trashed'], 'properties' => ['id' => ['type' => 'string', 'format' => 'uuid'], 'version' => ['type' => 'integer', 'minimum' => 1], 'trashed' => ['type' => 'boolean']]];
        $schemas['MediaPage'] = ['type' => 'object', 'required' => ['items', 'total', 'page', 'pages'], 'properties' => [
            'items' => ['type' => 'array', 'items' => ['$ref' => '#/components/schemas/MediaItem']],
            'total' => ['type' => 'integer'], 'page' => ['type' => 'integer'], 'pages' => ['type' => 'integer'],
        ]];
        $schemas['PublicTeaserMedia'] = ['type' => ['object', 'null'], 'additionalProperties' => false, 'required' => ['variants', 'alt'], 'properties' => [
            'alt'      => ['type' => 'string'],
            'variants' => ['type' => 'array', 'items' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['url', 'width', 'height', 'mime'], 'properties' => [
                'url' => ['type' => 'string'], 'width' => ['type' => 'integer'], 'height' => ['type' => 'integer'], 'mime' => ['type' => 'string'],
            ]]],
        ]];
        $item = $schemas['MediaItem'];

        foreach (['title', 'alt', 'caption'] as $field) {
            $item['properties'][$field] = $localized;
        }
        $item['properties']['alt']['description'] = 'The alt text by language. Empty after an upload: nothing is written from the file name (#2598), and an image is released only once one language has an alt text.';

        foreach (['filename', 'originalBytes', 'mime', 'uploadedAt'] as $field) {
            $item['properties'][$field]['readOnly'] = true;
        }
        $item['properties']['origin'] = ['type' => ['string', 'null'], 'maxLength' => 32, 'readOnly' => true, 'description' => 'Module id supplied by the image importer.'];
        $item['properties']['formerFolderName'] = ['type' => ['string', 'null'], 'maxLength' => 100, 'readOnly' => true, 'description' => 'Former folder display name retained when its folder is removed.'];
        $item['properties']['trashed'] = ['type' => 'boolean', 'readOnly' => true];
        $item['properties']['publicName'] = ['type' => ['string', 'null'], 'maxLength' => 80, 'pattern' => '^[a-z0-9]+(?:-[a-z0-9]+)*$', 'description' => 'The name in the public address (#2596). Null until an editor writes one or a release carries the one its sender was shown; a released file without a name is public under the plain address. It is never looked up: any other name for the same id and profile redirects to the current address.'];
        $item['properties']['publicNameSuggestion'] = ['type' => ['string', 'null'], 'readOnly' => true, 'description' => 'The name the rule proposes now: an edited title, else the alt text, else the key. Nothing stores it by itself: a release names a file only with the publicName or name its request carries. Sent with library reads and metadata changes and in the publication inventory; other answers may leave it out.'];
        $item['properties']['releaseState'] = ['type' => 'string', 'enum' => ['protected', 'public'], 'readOnly' => true];
        $item['properties']['releaseRevision'] = ['type' => 'integer', 'minimum' => 0, 'readOnly' => true];
        $item['properties']['releaseCurrent'] = ['type' => 'boolean', 'readOnly' => true, 'description' => 'Whether the explicit public grant covers the current preview profile.'];
        $item['properties']['regeneration'] = ['type' => ['object', 'null'], 'readOnly' => true, 'additionalProperties' => false, 'required' => ['status', 'attempts', 'error', 'retryAt'], 'properties' => ['status' => ['type' => 'string', 'enum' => ['queued', 'processing', 'succeeded', 'failed']], 'attempts' => ['type' => 'integer', 'minimum' => 0, 'maximum' => 3], 'error' => ['type' => ['string', 'null']], 'retryAt' => ['type' => 'integer', 'description' => 'Unix timestamp after which an interrupted pending generation can safely be replaced.']]];
        $item['properties']['publicUrl'] = ['type' => ['string', 'null'], 'readOnly' => true, 'description' => 'Public preview URL only for an explicitly released ready image.'];
        $item['properties']['originalUrl'] = ['type' => ['string', 'null'], 'readOnly' => true, 'description' => 'Authenticated media.read attachment; unavailable in trash; never public.'];
        $item['properties']['folderPath'] = ['type' => 'array', 'readOnly' => true, 'description' => 'Batched path projection on collection rows; empty for physical Files.', 'items' => ['type' => 'object', 'required' => ['id', 'name'], 'properties' => ['id' => ['type' => 'string', 'format' => 'uuid'], 'name' => ['type' => 'string']]]];
        $item['required'] = array_values(array_unique([...($item['required'] ?? []), 'trashed', 'releaseState', 'releaseRevision', 'releaseCurrent', 'regeneration', 'publicUrl', 'originalUrl']));
        $schemas['MediaItem'] = $item;
        $post = $schemas['BlogPost'];
        $post['properties']['teaserMedia'] = ['$ref' => '#/components/schemas/PublicTeaserMedia'];
        $schemas['BlogPost'] = $post;
        // API Platform supplies an ArrayObject. Keep the detail schema intact when trimming the list.
        $summary = (array) $post;
        $detailOnly = ['bodyHtml', 'alternates', 'teaserCaption'];

        foreach ($detailOnly as $field) {
            unset($summary['properties'][$field]);
        }
        $summary['required'] = array_values(array_diff($summary['required'] ?? [], $detailOnly));
        $schemas['PublicBlogSummary'] = $summary;
        $page = $schemas['BlogPage'];
        $page['properties']['items']['items'] = ['$ref' => '#/components/schemas/PublicBlogSummary'];
        $schemas['BlogPage'] = $page;
        $paths = $api->getPaths();
        $collection = $paths->getPath('/api/admin/media');
        $get = $collection?->getGet();
        $upload = $collection?->getPost();

        if ($collection instanceof PathItem && $upload instanceof Operation) {
            $responses = $upload->getResponses() ?? [];
            $responses['409'] = new Response('media_duplicate returns one readable duplicate with id, filename, version, trashed and canReplace. Trashed images and documents remain duplicates; restore them from Trash before use. Replacement of a trashed asset is refused. Active-file policies remain unchanged.');
            $collection = $collection->withPost($upload->withResponses($responses));
            $paths->addPath('/api/admin/media', $collection);
        }

        if ($collection instanceof PathItem && $get instanceof Operation) {
            $paths->addPath('/api/admin/media', $collection->withGet($get->withParameters([
                new Parameter('q', 'query', 'Literal substring of all title languages and filename.', schema: ['type' => 'string', 'maxLength' => 200]),
                new Parameter('folder', 'query', 'Folder UUID or root.', schema: ['type' => 'string', 'default' => 'root']),
                new Parameter('scope', 'query', 'Direct folder, its complete subtree, or the virtual global collection. Subtree of physical Files includes every folder.', schema: ['type' => 'string', 'enum' => ['folder', 'subtree', 'all'], 'default' => 'folder']),
                new Parameter('trashed', 'query', 'Trash only across all folders; false is the normal collection used by pickers.', schema: ['type' => 'boolean', 'default' => false]),
                new Parameter('released', 'query', 'Only released (true) or only not released (false) files; combines with scope.', schema: ['type' => 'boolean']),
                new Parameter('kind', 'query', 'Only images or only documents; without it both. Combines with every other parameter, and total and pages count the same files.', schema: ['type' => 'string', 'enum' => ['image', 'document']]),
                new Parameter('sort', 'query', schema: ['type' => 'string', 'enum' => ['date', 'name', 'size'], 'default' => 'date']),
                new Parameter('order', 'query', schema: ['type' => 'string', 'enum' => ['asc', 'desc'], 'default' => 'desc']),
                new Parameter('page', 'query', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 999999, 'default' => 1]),
                new Parameter('containing', 'query', 'File UUID: answers the page where this file stands in the order, instead of `page`. A file that the filters leave out is not on it.', schema: ['type' => 'string', 'format' => 'uuid']),
                new Parameter('limit', 'query', schema: ['type' => 'integer', 'enum' => [20, 24, 48, 96], 'minimum' => 1, 'maximum' => 100, 'default' => 20]),
            ])->withResponses(['200' => $this->response('MediaPage')])));
        }
        $usages = $paths->getPath('/api/admin/media/{id}/usages');

        if ($usages instanceof PathItem && $usages->getGet() instanceof Operation) {
            $paths->addPath('/api/admin/media/{id}/usages', $usages->withGet($usages->getGet()->withResponses(['200' => $this->response('MediaUsages')])));
        }
        $detail = $paths->getPath('/api/admin/media/{id}');

        if ($detail instanceof PathItem && $detail->getGet() instanceof Operation && $detail->getPatch() instanceof Operation && $detail->getDelete() instanceof Operation) {
            $patch = ['type' => 'object', 'additionalProperties' => false, 'required' => ['version'], 'properties' => [
                'version'    => ['type' => 'integer', 'minimum' => 1], 'key' => ['type' => ['string', 'null'], 'maxLength' => 100],
                'folderId'   => ['type' => ['string', 'null'], 'format' => 'uuid'],
                'publicName' => ['type' => ['string', 'null'], 'maxLength' => 80, 'pattern' => '^[a-z0-9]+(?:-[a-z0-9]+)*$', 'description' => 'The name in the public address. Another form, or a name Windows reserves, answers 422 with the violation publicName/invalid; a name with a telephone number answers publicName/contact_data. The stored name is exactly this value. Null takes the name away: a file that is not released is named by its next release, a released file is public under the plain address again.'],
            ]];

            foreach (['title', 'alt', 'caption'] as $field) {
                $patch['properties'][$field] = ['type' => 'object', 'additionalProperties' => ['type' => ['string', 'null'], 'maxLength' => 500]];
            }
            $paths->addPath('/api/admin/media/{id}', $detail
                ->withGet($detail->getGet()->withResponses(['200' => $this->response('MediaItem')]))
                ->withPatch($detail->getPatch()->withRequestBody(new RequestBody('Localized fields merge; null removes one translation.', new \ArrayObject(['application/merge-patch+json' => ['schema' => $patch]]), true))->withResponses(['200' => $this->response('MediaItem'), '409' => new Response('A key in use or required by the manifest cannot be renamed or cleared (in_use with visible items and revision). A stale version or a trashed file also causes a conflict.')]))
                ->withDelete($detail->getDelete()->withParameters([
                    ...($detail->getDelete()->getParameters() ?? []),
                    new Parameter('version', 'query', required: true, schema: ['type' => 'integer', 'minimum' => 1]),
                    new Parameter('confirm', 'query', schema: ['type' => 'boolean', 'default' => false]),
                    new Parameter('usageRevision', 'query', 'Revision returned by usages or the in_use problem. Rechecked under the media write lock.', schema: ['type' => 'string', 'pattern' => '^[a-f0-9]{64}$']),
                ])->withResponses(['204' => new Response('Permanently deleted from trash. Source content remains; missing media resolves to null.'), '409' => new Response('state_conflict for an active file, version conflict, or in_use with items and revision. A changed revision deletes nothing.', content: new \ArrayObject(['application/problem+json' => ['schema' => ['oneOf' => [['$ref' => '#/components/schemas/MediaInUse'], ['type' => 'object', 'properties' => ['code' => ['type' => 'string', 'enum' => ['state_conflict', 'version_conflict']]]]]]]]))])));
        }

        foreach (['trash', 'restore'] as $action) {
            $path = $paths->getPath('/api/admin/media/{id}/' . $action);

            if ($path instanceof PathItem && $path->getPost() instanceof Operation) {
                $properties = ['version' => ['type' => 'integer', 'minimum' => 1]];

                if ('trash' === $action) {
                    $properties += ['confirm' => ['type' => 'boolean'], 'usageRevision' => ['type' => 'string', 'pattern' => '^[a-f0-9]{64}$']];
                }
                $paths->addPath('/api/admin/media/{id}/' . $action, $path->withPost($path->getPost()
                    ->withSummary(('trash' === $action ? 'Take media offline without deleting bytes' : 'Restore retained metadata and folder, protected') . ' (media.delete).')
                    ->withDescription('Exact Origin and current version required. Trash rechecks usage confirmation and revision. Restore falls back to root if the retained folder is missing and never releases. Repeated successful actions are unchanged. Without media.read, returns only id, version and trashed; usage labels are omitted.')
                    ->withRequestBody(new RequestBody('Bounded lifecycle input.', new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['version'], 'properties' => $properties]]]), true))
                    ->withResponses(['200' => new Response('MediaItem with media.read, otherwise only id, version and trashed.', content: new \ArrayObject(['application/json' => ['schema' => ['oneOf' => [['$ref' => '#/components/schemas/MediaItem'], ['$ref' => '#/components/schemas/MediaLifecycle']]]]])), '409' => new Response('Version conflict or in_use with permission-filtered items and revision.'), '422' => new Response('Invalid input; nothing changed.')])));
            }
        }

        $release = $paths->getPath('/api/admin/media/{id}/release');

        $regenerate = $paths->getPath('/api/admin/media/{id}/regenerate');

        if ($regenerate instanceof PathItem && $regenerate->getPost() instanceof Operation) {
            $paths->addPath('/api/admin/media/{id}/regenerate', $regenerate->withPost($regenerate->getPost()->withSummary('Regenerate finite v2 previews from the retained original (media.update).')->withRequestBody(new RequestBody('Current version and exact Origin required. Existing previews and public approval remain unchanged until their separate activation or explicit replacement.', new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['version'], 'properties' => ['version' => ['type' => 'integer', 'minimum' => 1]]]]]), true))->withResponses(['202' => $this->response('MediaItem'), '409' => new Response('Stale version or processing already pending; nothing changed.'), '422' => new Response('Invalid request.')] )));
        }

        if ($release instanceof PathItem && $release->getPost() instanceof Operation) {
            $paths->addPath('/api/admin/media/{id}/release', $release->withPost($release->getPost()->withSummary('Explicitly release or revoke verified preview variants (media.publish).')->withRequestBody(new RequestBody('Exact Origin and current version required; no metadata operation implicitly releases.', new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['version', 'released'], 'properties' => ['version' => ['type' => 'integer', 'minimum' => 1], 'released' => ['type' => 'boolean'], 'publicName' => ['type' => 'string', 'maxLength' => 80, 'pattern' => '^[a-z0-9]+(?:-[a-z0-9]+)*$', 'description' => 'Only with released true: the public name the sender was shown (#2596), as publicNameSuggestion proposes it. A file without a name takes it; a file that has a name keeps its own. Without it nothing is named: no name is derived, and the file is public under its plain address.']]]]]), true))->withResponses(['200' => $this->response('MediaItem'), '409' => new Response('Stale version or trashed asset (state_conflict); nothing changed.'), '422' => new Response('Invalid request, unavailable verified previews, or an image without an alt text in any language (violation alt/alt_missing): no release writes one, an editor does (#2598). A document needs no alt text. publicName/invalid or publicName/contact_data for a refused name, publicName/unexpected for a name sent with a withdrawal.')])));
        }

        $name = new Parameter('name', 'path', description: 'The public name of the medium. Any other name answers 301 to the current address while the medium is released. A medium without a name answers under the plain address, `{width}.webp` or `document.{extension}`.', required: true, schema: ['type' => 'string', 'pattern' => '^' . MediaPublicName::ROUTE . '$']);
        $moved = new Response('Released, but not under this name: `Location` is the current address of the same bytes; public, no-cache, must-revalidate. Sent before validators and ranges are looked at.');
        $document = $paths->getPath('/media/{id}/{profile}/{name}.{extension}') ?? new PathItem();
        $operation = new Operation(responses: ['200' => new Response('The released document as an attachment (nosniff, default-src none; sandbox).', content: new \ArrayObject(['application/octet-stream' => ['schema' => ['type' => 'string', 'format' => 'binary']]])), '206' => new Response('Exact single byte range.'), '301' => $moved, '304' => new Response('Validator matched after the release check.'), '404' => new Response('Not a released document of this profile, under any name; no private details.'), '416' => new Response('Unsatisfiable range after the release check.'), '503' => new Response('State unavailable; no filesystem fallback.')], summary: 'Released document, download only, saved under its public name. Fresh release check before the name, ranges and validators; public, no-cache, must-revalidate. Errors private, no-store.', parameters: [
            new Parameter('id', 'path', required: true, schema: ['type' => 'string', 'format' => 'uuid']),
            new Parameter('profile', 'path', required: true, schema: ['type' => 'string', 'pattern' => '^d1-[a-f0-9]{64}$']),
            $name,
            new Parameter('extension', 'path', required: true, schema: ['type' => 'string', 'enum' => array_values(DocumentCheck::EXTENSIONS)]),
        ]);
        $paths->addPath('/media/{id}/{profile}/{name}.{extension}', $document->withGet($operation->withOperationId('media_document_get'))->withHead($operation->withOperationId('media_document_head')));

        foreach (['/media/{id}/{profile}/{name}-{width}.webp' => 'public_named', '/media/{id}/{profile}/{width}.webp' => 'public', '/api/admin/media/{id}/preview/{profile}/{width}.webp' => 'private', '/api/admin/media/{id}/original' => 'original'] as $path => $kind) {
            $parameters = [new Parameter('id', 'path', required: true, schema: ['type' => 'string', 'format' => 'uuid'])];

            if ('original' !== $kind) {
                $parameters[] = new Parameter('profile', 'path', required: true, schema: ['type' => 'string', 'pattern' => '^v[12]-[a-f0-9]{64}$']);
                $parameters[] = new Parameter('width', 'path', required: true, schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 8192]);
            }

            if ('public_named' === $kind) {
                array_splice($parameters, 2, 0, [$name]);
            }
            $description = match ($kind) {
                'public_named' => 'Stateless released-only preview under its public name. Fresh authorization before the name, ranges and validators; public, no-cache, must-revalidate. Errors private, no-store.',
                'public'       => 'Stateless released-only preview of an image without a public name, as every image released before v3.8.0. Once the image has a name: 301 to the named address. Errors private, no-store.',
                default        => 'Stateful media.read with fresh account revalidation. Private, no-store; originals are attachments. Admission precedes ranges and HEAD.',
            };
            $responses = ['200' => new Response('Authorized bytes.', content: new \ArrayObject(['application/octet-stream' => ['schema' => ['type' => 'string', 'format' => 'binary']]])), '206' => new Response('Exact authorized single byte range.'), '304' => new Response('Public validator matched after authorization; private routes return fresh bytes.'), '401' => new Response('Private route needs authentication.'), '403' => new Response('Private route needs media.read.'), '404' => new Response('Unavailable representation; no private details.'), '416' => new Response('Unsatisfiable range after authorization.'), '503' => new Response('State unavailable; no filesystem fallback.')];

            if ('public_named' === $kind || 'public' === $kind) {
                // Both forms serve the bytes or move: the plain one while the image has no name, the named one afterwards.
                $older = new Response($moved->getDescription() . ' Also for the `v1` profile of a picture whose released previews are `v2` (#2598): `Location` is the released preview of the same width, else the next larger, else the largest. The address of a file that was withdrawn, after a new file was released, moves to the released picture the same way.');
                $responses = ['200' => $responses['200'], '206' => $responses['206'], '301' => $older] + $responses;
            }
            $operation = new Operation(responses: $responses, summary: $description, parameters: $parameters);
            $paths->addPath($path, new PathItem(get: $operation->withOperationId('media_' . $kind . '_get'), head: $operation->withOperationId('media_' . $kind . '_head')));
        }

        return $api;
    }

    private function response(string $schema): Response
    {
        return new Response($schema, content: new \ArrayObject(['application/json' => ['schema' => ['$ref' => '#/components/schemas/' . $schema]]]));
    }
}
