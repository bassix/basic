<?php

declare(strict_types=1);

namespace App\Tests\Integration\Identity;

use App\Core\Identity\Presentation\Security\ActionMatrix;
use App\Core\Identity\Presentation\Security\FreshActions;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

#[Group('critical')]
final class FreshActionsTest extends KernelTestCase
{
    /** @return iterable<string,array{string,string,?string,bool}> */
    public static function actions(): iterable
    {
        yield 'comment approval' => ['POST', '/api/admin/comments/bulk', 'approve', false];

        yield 'comment trash' => ['POST', '/api/admin/comments/bulk', 'trash', false];

        yield 'comment deletion' => ['POST', '/api/admin/comments/bulk', 'delete', true];

        yield 'content trash' => ['POST', '/api/admin/blog/posts/{id}/trash', null, false];

        yield 'content restore' => ['POST', '/api/admin/blog/posts/{id}/restore', null, false];

        yield 'contact trash' => ['POST', '/api/admin/contact-requests/{id}/trash', null, false];

        yield 'contact restore' => ['POST', '/api/admin/contact-requests/{id}/restore', null, false];

        yield 'tag trash' => ['POST', '/api/admin/blog/tags/{id}/trash', null, false];

        yield 'tag restore' => ['POST', '/api/admin/blog/tags/{id}/restore', null, false];

        yield 'category trash' => ['POST', '/api/admin/blog/categories/{id}/trash', null, false];

        yield 'category restore' => ['POST', '/api/admin/blog/categories/{id}/restore', null, false];

        yield 'account trash changes access' => ['POST', '/api/admin/users/{id}/trash', null, true];

        yield 'account restore changes access' => ['POST', '/api/admin/users/{id}/restore', null, true];

        yield 'purge' => ['DELETE', '/api/admin/blog/posts/{id}', null, true];

        yield 'media trash' => ['POST', '/api/admin/media/{id}/trash', null, false];

        yield 'media restore' => ['POST', '/api/admin/media/{id}/restore', null, false];

        yield 'fixed bulk trash' => ['POST', '/api/admin/media/bulk-trash', null, false];

        yield 'fixed bulk restore' => ['POST', '/api/admin/media/bulk-restore', null, false];

        yield 'fixed bulk purge' => ['POST', '/api/admin/media/bulk-delete', null, true];

        yield 'body-selected bulk purge' => ['POST', '/api/admin/media/bulk', 'delete', true];

        yield 'body-selected move' => ['POST', '/api/admin/media/bulk', 'move', false];

        yield 'navigation root removal' => ['POST', '/api/admin/navigation/roots/{key}/remove', null, true];

        yield 'taxonomy root removal' => ['POST', '/api/admin/blog/category-roots/{key}/remove', null, true];

        yield 'end other devices' => ['POST', '/api/me/devices/end-others', null, true];

        yield 'profiles' => ['PATCH', '/api/admin/users/{id}/profiles', null, true];

        yield 'security settings' => ['PUT', '/api/admin/settings/security', null, true];
    }

    public function testTheExplicitFlagsBelongToRealCompiledRoutes(): void
    {
        self::bootKernel();
        $routes = self::getContainer()->get('router')->getRouteCollection();
        $flags = [];

        foreach ($routes->all() as $route) {
            $path = preg_replace('~\.\{_format\}$~', '', $route->getPath()) ?? $route->getPath();

            foreach ($route->getMethods() as $method) {
                $flags[$method . ' ' . $path] = $route->getDefault(ActionMatrix::FRESH);
            }
        }

        foreach (self::actions() as $case => [$method, $path, $bulk, $fresh]) {
            $key = $method . ' ' . $path;
            self::assertArrayHasKey($key, $flags, $case . ': no policy for a nonexistent route');
            $request = Request::create($path, $method, content: json_encode(['action' => $bulk], JSON_THROW_ON_ERROR));
            self::assertSame($fresh, FreshActions::requires(ActionMatrix::fresh($flags[$key]), $request), $case);
        }
    }

    public function testAnUnclassifiedWriteIsClosed(): void
    {
        $this->expectException(AccessDeniedException::class);
        FreshActions::requires(null, Request::create('/api/admin/new-action', 'POST'));
    }

    public function testAnUnknownBulkOperationIsClosed(): void
    {
        $this->expectException(AccessDeniedException::class);
        FreshActions::requires('media_bulk', Request::create('/api/admin/media/bulk', 'POST', content: '{"action":"unknown"}'));
    }
}
