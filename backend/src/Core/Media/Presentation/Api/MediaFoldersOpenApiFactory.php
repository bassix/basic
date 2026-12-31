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
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;

#[AsDecorator('api_platform.openapi.factory')]
final readonly class MediaFoldersOpenApiFactory implements OpenApiFactoryInterface
{
    public function __construct(#[AutowireDecorated] private OpenApiFactoryInterface $decorated)
    {
    }

    public function __invoke(array $context = []): OpenApi
    {
        $api = ($this->decorated)($context);
        $schemas = $api->getComponents()->getSchemas();
        $uuid = ['type' => 'string', 'format' => 'uuid'];
        $folderId = ['type' => ['string', 'null'], 'format' => 'uuid'];
        $version = ['type' => 'integer', 'minimum' => 1];
        $name = ['type' => 'string', 'minLength' => 1, 'maxLength' => 100, 'description' => 'Trimmed plain display text; no control or formatting characters.'];
        $revision = ['type' => 'string', 'pattern' => '^[a-f0-9]{64}$'];
        $structure = ['type' => 'integer', 'minimum' => 0, 'description' => 'Revision of the whole Media folder forest; every folder mutation advances it.'];
        $schemas['MediaFolder'] = ['type' => 'object', 'required' => ['id', 'parentId', 'name', 'version', 'revision', 'depth', 'sortOrder', 'hasChildren', 'createdAt', 'breadcrumbs'], 'properties' => [
            'id'          => $uuid, 'parentId' => $folderId, 'name' => $name, 'version' => $version, 'createdAt' => ['type' => 'string', 'format' => 'date-time'],
            'revision'    => $structure, 'depth' => ['type' => 'integer', 'minimum' => 0, 'maximum' => 31], 'sortOrder' => ['type' => 'integer', 'minimum' => 0], 'hasChildren' => ['type' => 'boolean'],
            'breadcrumbs' => ['type' => 'array', 'description' => 'Ordered ancestors followed by this folder.', 'items' => ['type' => 'object', 'required' => ['id', 'name'], 'properties' => ['id' => $uuid, 'name' => $name]]],
        ]];
        $schemas['MediaFolderPage'] = ['type' => 'object', 'required' => ['items', 'total', 'page', 'pages', 'revision'], 'properties' => [
            'items'    => ['type' => 'array', 'items' => ['$ref' => '#/components/schemas/MediaFolder']], 'total' => ['type' => 'integer'], 'page' => ['type' => 'integer'], 'pages' => ['type' => 'integer'],
            'revision' => $structure,
        ]];
        $schemas['MediaFolderDeletionPreview'] = ['type' => 'object', 'required' => ['folderCount', 'assetCount', 'usedCount', 'trashedCount', 'contentRevision', 'assets'], 'properties' => [
            'folderCount' => ['type' => 'integer', 'minimum' => 1, 'description' => 'Includes the selected folder.'],
            'assetCount'  => ['type' => 'integer', 'minimum' => 0, 'description' => 'Files that will newly move to trash.'],
            'usedCount'   => ['type' => 'integer', 'minimum' => 0], 'trashedCount' => ['type' => 'integer', 'minimum' => 0], 'contentRevision' => $revision,
            'assets'      => ['type' => 'array', 'description' => 'Only permission-visible usage groups.', 'items' => ['allOf' => [['$ref' => '#/components/schemas/MediaUsages'], ['type' => 'object', 'properties' => ['id' => $uuid]]]]],
        ]];
        $schemas['MediaFolderConflict'] = ['type' => 'object', 'properties' => [
            'code'             => ['type' => 'string', 'enum' => ['folder_not_empty', 'version_conflict', 'name_conflict', 'tree_repair_required']], 'currentVersion' => $version,
            'contentRevision'  => $revision, 'assetCount' => ['type' => 'integer'], 'folderCount' => ['type' => 'integer'], 'usedCount' => ['type' => 'integer'], 'trashedCount' => ['type' => 'integer'],
            'childFolders'     => ['type' => 'array', 'items' => ['type' => 'object', 'properties' => ['id' => $uuid, 'parentId' => $folderId, 'name' => $name, 'version' => $version, 'createdAt' => ['type' => 'string', 'format' => 'date-time']]]],
            'collisionRenames' => ['type' => 'array', 'items' => ['type' => 'object', 'properties' => ['id' => $uuid, 'name' => $name, 'newName' => $name]]],
        ]];
        $schemas['MediaBulkMove'] = ['type' => 'object', 'properties' => [
            'items'           => ['type' => 'array', 'items' => ['$ref' => '#/components/schemas/MediaItem']],
            'previousFolders' => ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['id', 'folderId'], 'properties' => ['id' => $uuid, 'folderId' => $folderId]]],
        ]];
        $schemas['MediaBulkPreview'] = ['type' => 'object', 'properties' => [
            'code'   => ['type' => 'string', 'enum' => ['in_use', 'version_conflict']], 'usageRevision' => $revision, 'currentVersion' => $version,
            'assets' => ['type' => 'array', 'items' => ['allOf' => [['$ref' => '#/components/schemas/MediaUsages'], ['type' => 'object', 'properties' => ['id' => $uuid]]]]],
        ]];
        $schemas['MediaBulkItemsResult'] = ['type' => 'object', 'required' => ['results', 'summary'], 'properties' => [
            'results' => ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['id', 'status'], 'properties' => [
                'id'   => $uuid, 'status' => ['type' => 'string', 'enum' => ['ok', 'unchanged', 'failed']],
                'code' => ['type' => 'string', 'description' => 'Only for failed (forbidden, not_found, folder_not_found, not_ready, alt_missing, version_conflict, state_conflict, in_use, invalid, name_invalid, name_contact_data, store_unavailable) and for an already deleted file (gone).'],
                'item' => ['oneOf' => [['$ref' => '#/components/schemas/MediaItem'], ['$ref' => '#/components/schemas/MediaLifecycle']]], 'previousFolderId' => $folderId,
            ]]],
            'summary' => ['type' => 'object', 'required' => ['ok', 'unchanged', 'failed'], 'properties' => ['ok' => ['type' => 'integer'], 'unchanged' => ['type' => 'integer'], 'failed' => ['type' => 'integer']]],
        ]];
        $paths = $api->getPaths();
        $collection = $paths->getPath('/api/admin/media-folders');

        if ($collection instanceof PathItem && $collection->getGet() instanceof Operation && $collection->getPost() instanceof Operation) {
            $paths->addPath('/api/admin/media-folders', $collection
                ->withGet($collection->getGet()->withParameters([
                    new Parameter('parent', 'query', 'Parent UUID or root.', schema: ['type' => 'string', 'default' => 'root']),
                    new Parameter('q', 'query', 'Literal substring, normalized like stored names.', schema: ['type' => 'string', 'maxLength' => 200]),
                    new Parameter('scope', 'query', schema: ['type' => 'string', 'enum' => ['folder', 'all'], 'default' => 'folder']),
                    new Parameter('page', 'query', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 999999, 'default' => 1]),
                    new Parameter('limit', 'query', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 100, 'default' => 20]),
                ])->withResponses(['200' => $this->response('MediaFolderPage')]))
                ->withPost($collection->getPost()->withRequestBody($this->body(['type' => 'object', 'additionalProperties' => false, 'required' => ['name'], 'properties' => ['name' => $name, 'parentId' => $folderId]]))->withResponses(['201' => $this->response('MediaFolder'), '409' => $this->response('MediaFolderConflict', true)])));
        }
        $detail = $paths->getPath('/api/admin/media-folders/{id}');

        if ($detail instanceof PathItem && $detail->getGet() instanceof Operation && $detail->getPatch() instanceof Operation && $detail->getDelete() instanceof Operation) {
            $paths->addPath('/api/admin/media-folders/{id}', $detail
                ->withGet($detail->getGet()->withResponses(['200' => $this->response('MediaFolder')]))
                ->withPatch($detail->getPatch()->withRequestBody($this->body(['type' => 'object', 'additionalProperties' => false, 'required' => ['version', 'name'], 'properties' => ['version' => $version, 'name' => $name]], true))->withResponses(['200' => $this->response('MediaFolder'), '409' => $this->response('MediaFolderConflict', true)]))
                ->withDelete($detail->getDelete()->withParameters([
                    ...($detail->getDelete()->getParameters() ?? []), new Parameter('version', 'query', required: true, schema: $version),
                    new Parameter('recursive', 'query', 'Explicit consent to trash all descendant files and remove all descendant folders.', schema: ['type' => 'boolean', 'default' => false]),
                    new Parameter('confirm', 'query', schema: ['type' => 'boolean', 'default' => false]), new Parameter('contentRevision', 'query', schema: $revision),
                ])->withResponses(['200' => new Response('Counts: folderCount (including selected folder), assetCount (newly trashed), usedCount, trashedCount. A recursive confirmation rechecks tree, file and usage revisions, processes files in chunks of 200 in one transaction, and never erases bytes.'), '204' => new Response('Empty folder deleted.'), '409' => $this->response('MediaFolderConflict', true)])));
        }
        $preview = $paths->getPath('/api/admin/media-folders/{id}/deletion-preview');

        if ($preview instanceof PathItem && $preview->getGet() instanceof Operation) {
            $paths->addPath('/api/admin/media-folders/{id}/deletion-preview', $preview->withGet($preview->getGet()
                ->withDescription('Read-only media.read preview; no password freshness requirement and no tree or file mutation. Private, no-store. Returns folderCount (including selected folder), assetCount (newly trashed), usedCount, trashedCount, contentRevision and permission-filtered usage groups. Confirmation requires a fresh-password DELETE with this exact contentRevision.')
                ->withParameters([...($preview->getGet()->getParameters() ?? []), new Parameter('version', 'query', required: true, schema: $version)])
                ->withResponses(['200' => $this->response('MediaFolderDeletionPreview'), '409' => $this->response('MediaFolderConflict', true)])));
        }
        $move = $paths->getPath('/api/admin/media-folders/{id}/move');

        if ($move instanceof PathItem && $move->getPost() instanceof Operation) {
            $paths->addPath('/api/admin/media-folders/{id}/move', $move->withPost($move->getPost()
                ->withDescription('Move the complete subtree under media.update and exact Origin. The server resolves stable target IDs into before/after/inside positions. Explicit null means inside physical Files; All media is never a destination. Maximum 10,000 folders and 32 levels. Originals, IDs and public grants remain unchanged. A damaged tree returns 409 tree_repair_required; transient unavailability returns 503 with Retry-After.')
                ->withRequestBody($this->body(['type' => 'object', 'additionalProperties' => false, 'required' => ['revision', 'targetId', 'position'], 'properties' => ['revision' => $structure, 'targetId' => $folderId, 'position' => ['type' => 'string', 'enum' => ['before', 'after', 'inside']]]]))
                ->withResponses(['200' => $this->response('MediaFolder'), '409' => $this->response('MediaFolderConflict', true), '422' => new Response('Invalid target, cycle, depth, size or input.'), '503' => new Response('Temporarily unavailable; retry after the indicated delay.')])));
        }
        $bulk = $paths->getPath('/api/admin/media/bulk');

        if ($bulk instanceof PathItem && $bulk->getPost() instanceof Operation) {
            $common = ['ids' => ['type' => 'array', 'minItems' => 1, 'maxItems' => 100, 'uniqueItems' => true, 'items' => $uuid], 'versions' => ['type' => 'object', 'additionalProperties' => $version, 'description' => 'Exactly one expected version per ID.']];
            $schema = ['oneOf' => [
                ['type' => 'object', 'additionalProperties' => false, 'required' => ['action', 'ids', 'versions', 'folderId'], 'properties' => $common + ['action' => ['type' => 'string', 'enum' => ['move']], 'folderId' => $folderId]],
                ['type' => 'object', 'additionalProperties' => false, 'required' => ['action', 'ids', 'versions'], 'properties' => $common + ['action' => ['type' => 'string', 'enum' => ['delete']], 'confirm' => ['type' => 'boolean'], 'usageRevision' => $revision]],
            ]];
            $paths->addPath('/api/admin/media/bulk', $bulk->withPost($bulk->getPost()->withDescription('Move requires media.update; delete requires media.delete. Exact Origin; whole-batch prevalidation under the shared media lock. Delete is restricted to trash (active files return state_conflict) and previews first; confirmation rechecks usageRevision.')->withRequestBody($this->body($schema))->withResponses([
                '200' => $this->response('MediaBulkMove'), '409' => $this->response('MediaBulkPreview', true),
            ])));
        }

        $items = ['type' => 'array', 'minItems' => 1, 'maxItems' => 200, 'items' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['id', 'version'], 'properties' => ['id' => $uuid, 'version' => $version]]];

        foreach (['release' => ['media.publish', 'Release verified ready files; a file without alternative text, not ready or with a stale version fails on its own. A file without a public name takes the name sent with it; without one it is public under its plain address. No name is derived.'], 'move' => ['media.update', 'Move files into a folder (null is the root).'], 'name' => ['media.update', 'Give files without a public name the name sent with each of them, also files that are released; a file that has a name keeps it and is unchanged. A refused name fails on its own with name_invalid or name_contact_data.'], 'trash' => ['media.delete', 'Trash files; used files report in_use and stay.'], 'restore' => ['media.delete', 'Restore retained metadata and folders, protected.'], 'delete' => ['media.delete', 'Permanently delete only trashed files; a file that is still used fails with in_use and stays.']] as $action => [$permission, $summary]) {
            $path = $paths->getPath('/api/admin/media/bulk-' . $action);

            if ($path instanceof PathItem && $path->getPost() instanceof Operation) {
                // A name is required to give one and optional at a release: a release without it names nothing.
                $named = $items;
                $named['items']['properties']['name'] = ['type' => 'string', 'pattern' => '^[a-z0-9]+(?:-[a-z0-9]+)*$', 'maxLength' => 80, 'description' => 'The public name the editor was shown for this file (#2596).'];
                $named['items']['required'] = 'name' === $action ? ['id', 'version', 'name'] : ['id', 'version'];
                $properties = ['items' => \in_array($action, ['name', 'release'], true) ? $named : $items] + ('move' === $action ? ['folderId' => $folderId] : []);
                $paths->addPath('/api/admin/media/bulk-' . $action, $path->withPost($path->getPost()->withSummary($summary . ' (' . $permission . ').')
                    ->withDescription('At most 200 unique files per request, exact Origin. The envelope is validated as a whole (422 changes nothing); then every file is checked and changed on its own and answered in results. A file already in the requested state is unchanged, so repeating the request is safe. Item metadata and previousFolderId require media.read; without it, item contains only id, version and trashed.')
                    ->withRequestBody($this->body(['type' => 'object', 'additionalProperties' => false, 'required' => array_keys($properties), 'properties' => $properties]))
                    ->withResponses(['200' => $this->response('MediaBulkItemsResult'), '403' => new Response('Missing ' . $permission . '.'), '422' => new Response('Invalid envelope or more than 200 files; nothing changed.')])));
            }
        }

        return $api;
    }

    /** @param array<string, mixed> $schema */
    private function body(array $schema, bool $patch = false): RequestBody
    {
        return new RequestBody('Media mutation.', new \ArrayObject([$patch ? 'application/merge-patch+json' : 'application/json' => ['schema' => $schema]]), true);
    }

    private function response(string $schema, bool $problem = false): Response
    {
        return new Response($schema, content: new \ArrayObject([$problem ? 'application/problem+json' : 'application/json' => ['schema' => ['$ref' => '#/components/schemas/' . $schema]]]));
    }
}
