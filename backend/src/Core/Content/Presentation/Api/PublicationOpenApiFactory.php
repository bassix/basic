<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api;

use ApiPlatform\OpenApi\Factory\OpenApiFactoryInterface;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use ApiPlatform\OpenApi\OpenApi;
use App\Core\Content\Application\ContentModel;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;

/** N3's private, finite contracts; the default v3 export is returned byte-for-byte unchanged. */
#[AsDecorator('api_platform.openapi.factory', priority: -80)]
final readonly class PublicationOpenApiFactory implements OpenApiFactoryInterface
{
    private const array LOCALES = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];
    public function __construct(#[AutowireDecorated] private OpenApiFactoryInterface $inner, private ContentModel $model)
    {
    }
    public function __invoke(array $context = []): OpenApi
    {
        $api = ($this->inner)($context);

        if ('v4' !== $this->model->value) {
            return $api;
        }$schemas = $api->getComponents()->getSchemas();

        if (!$schemas instanceof \ArrayObject) {
            return $api;
        }
        $uuid = ['type' => 'string', 'format' => 'uuid'];
        $locale = ['type' => 'string', 'enum' => self::LOCALES];
        $revision = ['type' => 'string', 'pattern' => '^[a-f0-9]{64}$', 'minLength' => 64, 'maxLength' => 64];
        $blocked = ['type' => 'array', 'maxItems' => 1, 'items' => ['type' => 'object', 'required' => ['code'], 'additionalProperties' => false, 'properties' => ['code' => ['type' => 'string', 'enum' => ['needs_content']]]]];
        $state = ['type' => 'string', 'enum' => ['absent', 'not_planned', 'draft', 'scheduled', 'published']];
        $schemas['EditorLanguageState'] = ['type' => 'object', 'additionalProperties' => false, 'required' => ['locale', 'state', 'version', 'hasTranslation', 'publishAt', 'publishedAt', 'publishFailure', 'overdue', 'unpublishedChanges', 'transitions', 'blocked'], 'properties' => ['overdue' => ['type' => 'boolean', 'description' => 'Scheduled, and its time passed more than five minutes ago: the schedule does not run (#3055).'], 'locale' => $locale, 'state' => $state, 'version' => ['type' => 'integer', 'minimum' => 0], 'hasTranslation' => ['type' => 'boolean'], 'publishAt' => ['type' => ['string', 'null'], 'format' => 'date-time'], 'publishedAt' => ['type' => ['string', 'null'], 'format' => 'date-time'], 'publishFailure' => ['type' => ['string', 'null'], 'enum' => [null, 'release_not_permitted', 'publication_blocked']], 'unpublishedChanges' => ['type' => 'boolean'], 'transitions' => ['type' => 'array', 'maxItems' => 5, 'items' => $state], 'blocked' => $blocked]];
        $schemas['EditorPageLanguages'] = ['type' => 'object', 'additionalProperties' => false, 'required' => ['languages'], 'properties' => ['languages' => ['type' => 'array', 'maxItems' => 7, 'items' => ['$ref' => '#/components/schemas/EditorLanguageState']]]];
        $release = ['type' => 'array', 'maxItems' => 200, 'items' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['id', 'version'], 'properties' => ['id' => $uuid, 'version' => ['type' => 'integer', 'minimum' => 1], 'name' => ['type' => 'string', 'maxLength' => 80, 'pattern' => '^[a-z0-9]+(?:-[a-z0-9]+)*$', 'description' => 'The public name the sender was shown for this image (#2596). An image without a name takes it, at once or when a schedule runs. Without it nothing is named: the image is public under its plain address.']]]];
        $schemas['EditorPageStateInput'] = ['type' => 'object', 'additionalProperties' => false, 'required' => ['to', 'revision'], 'properties' => ['to' => $state, 'revision' => ['type' => 'integer', 'minimum' => 0], 'publishAt' => ['type' => ['string', 'null'], 'format' => 'date-time'], 'checkRevision' => $revision, 'releaseMedia' => $release], 'allOf' => [['if' => ['properties' => ['to' => ['enum' => ['published', 'scheduled']]]], 'then' => ['required' => ['checkRevision']]], ['if' => ['properties' => ['to' => ['const' => 'scheduled']]], 'then' => ['required' => ['publishAt'], 'properties' => ['publishAt' => ['type' => 'string', 'format' => 'date-time']]]]]];
        $pageUse = ['type' => 'object', 'additionalProperties' => false, 'required' => ['pageId', 'title', 'path', 'publishedLanguages'], 'properties' => ['pageId' => $uuid, 'title' => ['type' => 'string', 'maxLength' => 200], 'path' => ['type' => 'string', 'maxLength' => 16384], 'publishedLanguages' => ['type' => 'array', 'maxItems' => 7, 'items' => $locale]]];
        $shared = ['type' => 'array', 'maxItems' => 20, 'items' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['contentId', 'name', 'pages'], 'properties' => ['contentId' => $uuid, 'name' => ['type' => 'string', 'maxLength' => 120], 'pages' => ['type' => 'array', 'description' => 'Every affected published page is named; no silent truncation.', 'items' => $pageUse]]]];
        $reference = ['type' => 'object', 'required' => ['id', 'version', 'state', 'usedIn', 'asset'], 'additionalProperties' => false, 'properties' => ['id' => $uuid, 'version' => ['type' => ['integer', 'null'], 'minimum' => 1], 'state' => ['type' => 'string', 'enum' => ['releasable', 'alt_missing', 'not_ready', 'failed', 'missing']], 'usedIn' => ['type' => 'array', 'items' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['place', 'locale'], 'properties' => ['place' => ['type' => 'string', 'enum' => ['teaser', 'block']], 'locale' => $locale, 'contentId' => $uuid]]], 'asset' => ['anyOf' => [['$ref' => '#/components/schemas/MediaItem'], ['type' => 'null']]]]];
        $references = ['type' => 'array', 'maxItems' => 200, 'items' => $reference];
        $revisions = ['type' => 'object', 'additionalProperties' => false, 'properties' => array_fill_keys(self::LOCALES, $revision)];
        $schemas['EditorPublicationCheck'] = ['type' => 'object', 'additionalProperties' => false, 'required' => ['references', 'truncated', 'releasableBy', 'limit', 'sharedContents', 'blocked', 'checkRevisions', 'pageVersion', 'contentVersions'], 'properties' => ['references' => $references, 'truncated' => ['type' => 'boolean'], 'releasableBy' => ['type' => 'array', 'items' => ['type' => 'string']], 'limit' => ['type' => 'integer', 'const' => 200], 'sharedContents' => $shared, 'blocked' => $blocked, 'checkRevisions' => $revisions, 'pageVersion' => ['type' => 'integer', 'minimum' => 1], 'contentVersions' => ['type' => 'array', 'maxItems' => 20, 'items' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['contentId', 'version'], 'properties' => ['contentId' => $uuid, 'version' => ['type' => 'integer', 'minimum' => 1]]]]]];

        foreach (['EditorPage', 'EditorPageChange', 'EditorPageCreate'] as $name) {
            if (isset($schemas[$name]['properties']['languages'])) {
                $schemas[$name]['properties']['languages'] = $schemas['EditorPageLanguages']['properties']['languages'];
            }
        }
        $choice = ['type' => 'object', 'additionalProperties' => false, 'required' => ['id', 'labels', 'paths'], 'properties' => ['id' => $uuid, 'labels' => ['type' => 'object', 'additionalProperties' => ['type' => 'string', 'maxLength' => 200]], 'paths' => ['type' => 'object', 'additionalProperties' => ['type' => 'string', 'maxLength' => 16384]]]];
        $schemas['EditorPageChoices'] = ['type' => 'object', 'additionalProperties' => false, 'required' => ['items', 'total', 'page', 'pages'], 'properties' => ['items' => ['type' => 'array', 'maxItems' => 25, 'items' => $choice], 'total' => ['type' => 'integer', 'minimum' => 0], 'page' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 999999], 'pages' => ['type' => 'integer', 'minimum' => 1]]];
        $id = new Parameter('id', 'path', required: true, schema: $uuid);
        $language = new Parameter('locale', 'path', required: true, schema: $locale);

        foreach (['/api/admin/pages/{id}/languages' => 'EditorPageLanguages', '/api/admin/pages/{id}/publication-check' => 'EditorPublicationCheck', '/api/admin/pages/choices' => 'EditorPageChoices'] as $path => $schema) {
            $item = $api->getPaths()->getPath($path);
            $get = $item?->getGet();

            if (!$item instanceof \ApiPlatform\OpenApi\Model\PathItem || !$get instanceof Operation) {
                continue;
            }$parameters = '/api/admin/pages/choices' === $path ? [new Parameter('search', 'query', schema: ['type' => 'string', 'maxLength' => 120]), new Parameter('page', 'query', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 999999]), new Parameter('pageSize', 'query', schema: ['type' => 'integer', 'const' => 25]), new Parameter('ids[]', 'query', 'Resolve at most 20 selected UUIDs; cannot combine with other query parameters.', schema: ['type' => 'array', 'maxItems' => 20, 'items' => $uuid], explode: true)] : [$id];

            if ('EditorPublicationCheck' === $schema) {
                $parameters[] = new Parameter('locale', 'query', 'Omitted: every currently published language, as used by Save and publish.', schema: $locale);
            }$responses = $get->getResponses() ?? [];
            $responses['200'] = $this->response($schema, 'Private no-store. Page read permission; publication inventory also needs content.read. Inventory is limited to 30 calls per account per minute; references include every attached content and page teaser. Compare pageVersion/contentVersions with the saved editor, then pass checkRevisions[locale] on confirmation.');
            $api->getPaths()->addPath($path, $item->withGet($get->withParameters($parameters)->withResponses($responses)));
        }
        $path = '/api/admin/pages/bulk/publication-check';
        $item = $api->getPaths()->getPath($path);
        $post = $item?->getPost();

        if ($item instanceof \ApiPlatform\OpenApi\Model\PathItem && $post instanceof Operation) {
            $input = ['type' => 'object', 'additionalProperties' => false, 'required' => ['ids', 'locale'], 'properties' => [
                'ids'    => ['type' => 'array', 'minItems' => 1, 'maxItems' => 100, 'uniqueItems' => true, 'items' => $uuid],
                'locale' => $locale,
            ]];
            $row = ['type' => 'object', 'additionalProperties' => false, 'required' => ['id'], 'properties' => [
                'id'           => $uuid, 'language' => ['$ref' => '#/components/schemas/EditorLanguageState'], 'check' => ['$ref' => '#/components/schemas/EditorPublicationCheck'],
                'retainedDate' => ['type' => ['string', 'null'], 'format' => 'date-time'],
                'reason'       => ['type' => 'string', 'enum' => ['not_found', 'check_failed']],
            ], 'oneOf' => [['required' => ['language', 'check', 'retainedDate']], ['required' => ['reason']]]];
            $schemas['EditorPublicationChecks'] = ['type' => 'object', 'required' => ['items'], 'properties' => ['items' => ['type' => 'array', 'maxItems' => 100, 'items' => $row]]];
            $responses = $post->getResponses() ?? [];
            $responses['200'] = $this->response('EditorPublicationChecks', 'One result per selected page. One publication check per request. Private, no-store.');
            $body = new RequestBody('Requires page.read, page.write, page.publish and content.read. Send the exact Origin.', new \ArrayObject(['application/json' => ['schema' => $input]]), true);
            $api->getPaths()->addPath($path, $item->withPost($post->withRequestBody($body)->withResponses($responses)));
        }

        $path = '/api/admin/pages/{id}/languages/{locale}/state';
        $item = $api->getPaths()->getPath($path);
        $post = $item?->getPost();

        if ($item instanceof \ApiPlatform\OpenApi\Model\PathItem && $post instanceof Operation) {
            $responses = $post->getResponses() ?? [];
            $responses['200'] = $this->response('EditorPageLanguages', 'Every site-language state after the atomic selected-language change.');
            $responses['409'] = new Response('version_conflict with currentVersion on stale language revision, changed page/content draft or shared publication usages. Nothing is written; refresh the inventory and obtain confirmation again. publication_blocked carries references, sharedContents and blocked when media or content/date prerequisites prevent publication.');
            $responses['422'] = new Response('Bounded field/code violations for transition_not_allowed, no_translation, not_in_future and invalid/stale/unreferenced releaseMedia items.');
            $api->getPaths()->addPath($path, $item->withPost($post->withParameters([$id, $language])->withRequestBody(new RequestBody('JSON at most 32,768 bytes; matching Origin. revision is the observed language.version; checkRevision is required for published/scheduled. page.write plus page.publish for publish/schedule/withdraw, page.language.manage for not-planned/absent. No password refresh. Media release requires per-file media.publish. Scheduling validates now and publishes the then-current draft, rechecking account authority/readiness at due time.', new \ArrayObject(['application/json' => ['schema' => ['$ref' => '#/components/schemas/EditorPageStateInput']]]), true))->withResponses($responses)));
        }

        return $api;
    }
    private function response(string $schema, string $description): Response
    {
        return new Response($description, content: new \ArrayObject(['application/json' => ['schema' => ['$ref' => '#/components/schemas/' . $schema]]]));
    }
}
