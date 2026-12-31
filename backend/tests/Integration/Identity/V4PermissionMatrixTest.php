<?php

declare(strict_types=1);

namespace App\Tests\Integration\Identity;

use App\Core\Identity\Presentation\Security\ActionMatrix;
use App\Tests\Support\ContentV4Kernel;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Routing\RouterInterface;

#[Group('critical')]
#[Group('content-v4')]
final class V4PermissionMatrixTest extends KernelTestCase
{
    public function testUnknownBulkOperationIsDenied(): void
    {
        $this->expectException(\Symfony\Component\Security\Core\Exception\AccessDeniedException::class);
        \App\Core\Identity\Presentation\Security\FreshActions::requires('page_bulk', new \Symfony\Component\HttpFoundation\Request(content: '{"action":"unknown"}'));
    }

    public function testEveryCompiledV4GuardedOperationDeclaresItsActionAndWriteFreshness(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $matrix = $container->get(ActionMatrix::class)->of($container->get(RouterInterface::class)->getRouteCollection());
        self::assertSame([], $matrix['problems']);
        $rows = [];

        foreach ($matrix['rows'] as $row) {
            self::assertNotSame('', $row['action']);

            if (!in_array($row['method'], ['GET', 'HEAD', 'OPTIONS'], true)) {
                self::assertNotNull($row['fresh'], $row['method'] . ' ' . $row['path']);
            }
            $rows[$row['method'] . ' ' . $row['path']] = $row;
        }

        foreach (['POST /api/admin/pages', 'PUT /api/admin/pages/{id}'] as $operation) {
            self::assertSame('page.write', $rows[$operation]['action']);
            self::assertFalse($rows[$operation]['fresh']);
        }
        // The shared preview also enforces page.write or content.write before rendering.
        self::assertSame('content.read', $rows['POST /api/admin/pages/preview']['action']);
        self::assertFalse($rows['POST /api/admin/pages/preview']['fresh']);

        foreach (['GET /api/admin/pages/{id}/languages', 'GET /api/admin/pages/{id}/publication-check'] as $operation) {
            self::assertSame('page.read', $rows[$operation]['action']);
            self::assertNull($rows[$operation]['fresh']);
        }
        self::assertSame('page.write', $rows['POST /api/admin/pages/{id}/languages/{locale}/state']['action']);
        self::assertFalse($rows['POST /api/admin/pages/{id}/languages/{locale}/state']['fresh']);

        foreach (['POST /api/admin/pages/{id}/trash', 'POST /api/admin/pages/{id}/restore', 'DELETE /api/admin/pages/{id}'] as $operation) {
            self::assertSame('page.delete', $rows[$operation]['action']);
            self::assertSame(str_starts_with($operation, 'DELETE'), $rows[$operation]['fresh']);
        }
        self::assertSame('page.read', $rows['GET /api/admin/pages']['action']);
        // Bulk authorizes its selection, then enforces each item's permission and irreversible delete gate.
        self::assertSame('page.read', $rows['POST /api/admin/pages/bulk/publication-check']['action']);
        self::assertFalse($rows['POST /api/admin/pages/bulk/publication-check']['fresh']);
        self::assertSame('page.read', $rows['POST /api/admin/pages/bulk']['action']);
        self::assertSame('page_bulk', $rows['POST /api/admin/pages/bulk']['fresh']);

        foreach (['trash', 'restore', 'withdraw', 'publish', 'delete'] as $action) {
            $request = new \Symfony\Component\HttpFoundation\Request(content: json_encode(['action' => $action], JSON_THROW_ON_ERROR));
            self::assertSame('delete' === $action, \App\Core\Identity\Presentation\Security\FreshActions::requires('page_bulk', $request));
        }

        $approval = new \Symfony\Component\HttpFoundation\Request(content: '{"action":"publish","items":[{"releaseMedia":{"image":1}}]}');
        self::assertFalse(\App\Core\Identity\Presentation\Security\FreshActions::requires('page_bulk', $approval));

        foreach (['POST /api/admin/contents', 'PUT /api/admin/contents/{id}', 'POST /api/admin/contents/{id}/copy'] as $operation) {
            self::assertSame('content.write', $rows[$operation]['action']);
            self::assertFalse($rows[$operation]['fresh']);
        }

        foreach (['POST /api/admin/contents/{id}/trash', 'POST /api/admin/contents/{id}/restore', 'DELETE /api/admin/contents/{id}'] as $operation) {
            self::assertSame('content.delete', $rows[$operation]['action']);
            self::assertSame(str_starts_with($operation, 'DELETE'), $rows[$operation]['fresh']);
        }

        foreach (['GET /api/admin/contents', 'GET /api/admin/contents/{id}', 'GET /api/admin/contents/{id}/trash-check'] as $operation) {
            self::assertSame('content.read', $rows[$operation]['action']);
            self::assertNull($rows[$operation]['fresh']);
        }
        self::assertSame('content.read', $rows['POST /api/admin/contents/bulk']['action']);
        self::assertSame('page_bulk', $rows['POST /api/admin/contents/bulk']['fresh']);
        $routes = $container->get(RouterInterface::class)->getRouteCollection();

        foreach (['posts', 'categories', 'tags', 'feed', 'sitemap'] as $kind) {
            $route = $routes->get('content_' . $kind . '_v4');
            self::assertNotNull($route);
            self::assertSame('/api/' . $kind, $route->getPath());
            self::assertSame(['GET'], $route->getMethods());
            self::assertFalse(ActionMatrix::guards($route->getPath()));
            self::assertNull($route->getDefault(ActionMatrix::ACTION));
            self::assertNull($route->getDefault(ActionMatrix::FRESH));
        }
        self::assertSame('page.write', $rows['GET /api/admin/page-edit/page/{id}']['action']);
        self::assertNull($rows['GET /api/admin/page-edit/page/{id}']['fresh']);
        self::assertSame('content.read', $rows['GET /api/admin/contents/{id}']['action']);
        self::assertSame('structure.read', $rows['GET /api/admin/structure']['action']);
        self::assertSame('structure.write', $rows['PUT /api/admin/structure/{id}']['action']);
    }

    /** @param array<array-key, mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }
}
