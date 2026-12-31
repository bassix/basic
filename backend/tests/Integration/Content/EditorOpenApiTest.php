<?php

declare(strict_types=1);

namespace App\Tests\Integration\Content;

use ApiPlatform\OpenApi\Factory\OpenApiFactoryInterface;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use ApiPlatform\OpenApi\Model\PathItem;
use ApiPlatform\OpenApi\Model\Response;
use App\Tests\Support\ContentV4Kernel;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpKernel\KernelInterface;

#[Group('content-v4')]
final class EditorOpenApiTest extends KernelTestCase
{
    public function testV4DocumentsOneSaveAndStructureWithPageLifecycleEndpoints(): void
    {
        self::bootKernel();
        $api = self::getContainer()->get(OpenApiFactoryInterface::class)();
        $paths = $api->getPaths();
        $create = $paths->getPath('/api/admin/pages')?->getPost();
        self::assertNotNull($create);
        $request = $create->getRequestBody()?->getContent();
        self::assertNotNull($request);
        self::assertArrayHasKey('application/json', $request);
        self::assertSame('#/components/schemas/EditorPageCreate', $request['application/json']['schema']['$ref']);
        self::assertNotNull($paths->getPath('/api/admin/pages')?->getGet());
        self::assertNotNull($paths->getPath('/api/admin/structure')?->getGet());
        self::assertNotNull($paths->getPath('/api/admin/structure/roots')?->getGet());
        self::assertNotNull($paths->getPath('/api/admin/pages/preview')?->getPost());
        self::assertNotNull($paths->getPath('/api/admin/pages/{id}/trash'));
        self::assertNotNull($paths->getPath('/api/admin/pages/{id}/restore'));
        $copy = $paths->getPath('/api/admin/pages/{id}/copy')?->getPost()?->getRequestBody()?->getContent();
        self::assertNotNull($copy);
        self::assertSame('#/components/schemas/EditorPageCopy', $copy['application/json']['schema']['$ref']);
        $pagePath = $paths->getPath('/api/admin/pages/{id}');
        self::assertInstanceOf(PathItem::class, $pagePath);
        self::assertNotNull($pagePath->getDelete());
        self::assertNotNull($paths->getPath('/api/admin/pages/bulk'));
        self::assertNotNull($paths->getPath('/api/admin/pages/{id}/languages/{locale}/state'));
        self::assertNotNull($paths->getPath('/api/admin/pages/{id}/publication-check'));
        self::assertNotNull($paths->getPath('/api/admin/pages/choices'));
        self::assertArrayHasKey('409', $create->getResponses() ?? []);
        self::assertArrayHasKey('429', $create->getResponses() ?? []);
        $conflict = ($create->getResponses() ?? [])['409'] ?? null;
        self::assertInstanceOf(Response::class, $conflict);
        $conflictDescription = $conflict->getDescription();
        self::assertNotNull($conflictDescription);
        self::assertStringContainsString('pageTitle', $conflictDescription);

        foreach ([$create, $pagePath->getGet(), $paths->getPath('/api/admin/contents/{id}')?->getGet(), $paths->getPath('/api/admin/contents')?->getGet()] as $read) {
            self::assertInstanceOf(Operation::class, $read);
            $locale = array_find($read->getParameters() ?? [], static fn ($parameter): bool => $parameter instanceof Parameter && 'locale' === $parameter->getName());
            self::assertInstanceOf(Parameter::class, $locale);
            self::assertFalse($locale->getRequired());
        }
        $validation = ($create->getResponses() ?? [])['422'] ?? null;
        self::assertInstanceOf(Response::class, $validation);
        $description = $validation->getDescription();
        self::assertNotNull($description);
        self::assertStringContainsString('translations.de.title', $description);
        self::assertStringContainsString('contents.2.contentId', $description);
        $schemas = $api->getComponents()->getSchemas();
        self::assertNotNull($schemas);

        foreach (['EditorPageCreate', 'EditorPageChange', 'EditorBlockInput', 'PublishedPageV4', 'MediaUsages'] as $name) {
            self::assertArrayHasKey($name, $schemas);
        }
        self::assertArrayNotHasKey('pages', $schemas['BlockTypes']['properties']);
        self::assertSame(['to', 'revision'], $schemas['EditorPageStateInput']['required']);
        self::assertSame(64, $schemas['EditorPageStateInput']['properties']['checkRevision']['maxLength']);
        self::assertSame(20, $schemas['EditorPublicationCheck']['properties']['contentVersions']['maxItems']);
        self::assertArrayHasKey('pageVersion', $schemas['EditorPublicationCheck']['properties']);
        self::assertSame(25, $schemas['EditorPageChoices']['properties']['items']['maxItems']);
        self::assertFalse($schemas['EditorPageCreate']['additionalProperties']);
        self::assertSame(['type', 'entry', 'translations', 'contents'], $schemas['EditorPageCreate']['required']);
        self::assertSame(['version', 'translations', 'contents'], $schemas['EditorPageChange']['required']);
        self::assertArrayHasKey('translations', $schemas['EditorBlockInput']['properties']);
        self::assertArrayNotHasKey('texts', $schemas['EditorBlockInput']['properties']);

        foreach (['/api/admin/contents', '/api/admin/contents/{id}', '/api/admin/contents/{id}/copy', '/api/admin/contents/{id}/trash', '/api/admin/contents/{id}/restore', '/api/admin/contents/{id}/trash-check', '/api/admin/contents/bulk'] as $path) {
            self::assertNotNull($paths->getPath($path));
        }
        $contentPath = $paths->getPath('/api/admin/contents/{id}');
        self::assertInstanceOf(PathItem::class, $contentPath);
        self::assertNotNull($contentPath->getPut());
        self::assertNotNull($contentPath->getDelete());
        self::assertSame(['version', 'name', 'blocks'], $schemas['EditorContentChange']['required']);
        self::assertSame(['trash', 'restore', 'delete'], $schemas['EditorContentBulkInput']['properties']['action']['enum']);
        $contentParameters = $paths->getPath('/api/admin/contents')?->getGet()?->getParameters() ?? [];
        self::assertSame(['search', 'type', 'usage', 'state', 'language', 'status', 'sort', 'direction', 'page', 'pageSize', 'locale'], array_map(static fn (Parameter $parameter): string => $parameter->getName(), $contentParameters));

        foreach (['posts', 'categories', 'tags', 'feed', 'sitemap'] as $endpoint) {
            self::assertNotNull($paths->getPath('/api/' . $endpoint)?->getGet());
        }
        $paging = array_find($paths->getPath('/api/pages/{locale}/{path}')?->getGet()?->getParameters() ?? [], static fn ($parameter): bool => $parameter instanceof Parameter && 'page' === $parameter->getName());
        self::assertInstanceOf(Parameter::class, $paging);
        self::assertSame(['type' => 'integer', 'minimum' => 1, 'maximum' => 999999], $paging->getSchema());
        self::assertSame(['page', 'post', 'listing', 'group'], $schemas['PublishedPageV4']['properties']['type']['enum']);
        self::assertSame(['string', 'null'], $schemas['MediaUsages']['properties']['items']['items']['properties']['href']['type']);
    }

    /** @param array<array-key, mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }
}
