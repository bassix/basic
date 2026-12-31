<?php

declare(strict_types=1);

namespace App\Tests\Unit\Identity;

use App\Core\Identity\Application\CorePermissionCatalog;
use App\Core\Identity\Application\ProfilesAllowed;
use App\Core\Identity\Presentation\Security\ActionMatrix;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Routing\Route;
use Symfony\Component\Routing\RouteCollection;

/**
 * R-32-39: routes built the way API Platform builds them from an operation (`defaults` of the operation become route
 * defaults next to `_api_resource_class`), for a fixture resource with one operation per case.
 *
 * @phpstan-import-type Row from ActionMatrix
 */
#[Group('critical')]
final class ActionMatrixTest extends TestCase
{
    public function testAnOperationWithExactlyOneCataloguedActionBecomesARow(): void
    {
        $matrix = $this->matrix(['fixture_get' => $this->operation('/api/admin/fixtures/{id}.{_format}', 'GET', 'contact.read')]);

        self::assertSame([], $matrix['problems']);
        self::assertSame([['method' => 'GET', 'path' => '/api/admin/fixtures/{id}', 'action' => 'contact.read', 'profiles' => ['ROLE_ADMIN', 'ROLE_CONTACT'], 'fresh' => null]], $matrix['rows']);
    }

    public function testAnOperationWithoutAnActionFails(): void
    {
        $matrix = $this->matrix(['fixture_post' => $this->operation('/api/admin/fixtures', 'POST', null)]);

        self::assertContains('Route "fixture_post" (/api/admin/fixtures) must declare exactly one action as a string in "_action".', $matrix['problems']);
        self::assertContains('Route "fixture_post" (POST /api/admin/fixtures) needs an explicit _fresh_password route default.', $matrix['problems']);
        self::assertCount(2, $matrix['problems']);
    }

    public function testEveryBlogActionIsGrantedToAdminAndEditorialOnly(): void
    {
        foreach (['blog.read', 'blog.write', 'blog.publish', 'blog.delete'] as $action) {
            $matrix = $this->matrix(['blog' => $this->operation('/api/admin/blog/posts', 'POST', $action, false)]);
            self::assertSame([], $matrix['problems']);
            self::assertSame(['ROLE_ADMIN', 'ROLE_EDITORIAL'], $matrix['rows'][0]['profiles']);
        }
    }

    public function testAnOperationWithTwoActionsFails(): void
    {
        $matrix = $this->matrix(['fixture_patch' => $this->operation('/api/admin/fixtures/{id}', 'PATCH', ['contact.read', 'contact.status'])]);

        self::assertContains('Route "fixture_patch" (/api/admin/fixtures/{id}) must declare exactly one action as a string in "_action".', $matrix['problems']);
        self::assertCount(2, $matrix['problems']);
    }

    public function testAnActionOutsideTheCatalogFails(): void
    {
        $matrix = $this->matrix(['fixture_delete' => $this->operation('/api/me/fixtures/{id}', 'DELETE', 'news.delete')]);

        self::assertContains('Route "fixture_delete" (/api/me/fixtures/{id}) declares "news.delete", which no profile of the catalog grants.', $matrix['problems']);
        self::assertCount(2, $matrix['problems']);
    }

    public function testAPolicyOnAnotherOperationCannotHideAMissingOrInvalidWritePolicy(): void
    {
        foreach ([null, 'unknown'] as $flag) {
            $matrix = $this->matrix([
                'old_read'  => $this->operation('/api/admin/fixtures', 'GET', 'contact.read', false),
                'new_write' => $this->operation('/api/admin/fixtures', 'POST', 'contact.read', $flag),
            ]);
            self::assertSame(['Route "new_write" (POST /api/admin/fixtures) needs an explicit _fresh_password route default.'], $matrix['problems']);
        }

        foreach ([true, false] as $flag) {
            $matrix = $this->matrix(['write' => $this->operation('/api/admin/fixtures', 'POST', 'contact.read', $flag)]);
            self::assertSame([], $matrix['problems']);
            self::assertSame($flag, $matrix['rows'][0]['fresh']);
        }
    }

    public function testTheBodySelectedPolicyCannotBeUsedByAnUnrelatedOperation(): void
    {
        $matrix = $this->matrix(['unrelated' => $this->operation('/api/admin/fixtures', 'POST', 'contact.read', 'media_bulk')]);
        self::assertSame(['Route "unrelated" (POST /api/admin/fixtures) may use media_bulk only on the legacy Media bulk operation.'], $matrix['problems']);
    }

    public function testOnlyAdminAndOwnAccountRoutesAreInTheMatrix(): void
    {
        $matrix = $this->matrix([
            'public'     => $this->operation('/api/site', 'GET', null),
            'session'    => $this->operation('/api/session', 'GET', null),
            'lookalike'  => $this->operation('/api/administrators', 'GET', null),
            'login'      => $this->operation('/api/login', 'POST', null),
            'me'         => $this->operation('/api/me', 'GET', 'me.read'),
            'admin_root' => $this->operation('/api/admin', 'GET', 'users.read'),
        ]);

        self::assertSame([], $matrix['problems']);
        self::assertSame([['GET', '/api/admin'], ['GET', '/api/me']], array_map(static fn (array $row): array => [$row['method'], $row['path']], $matrix['rows']));
    }

    public function testTheMarkdownIsATableOfMethodPathActionAndProfiles(): void
    {
        $markdown = ActionMatrix::markdown($this->matrix(['me' => $this->operation('/api/me', 'GET', 'me.read')])['rows']);

        self::assertStringStartsWith("# Permissions\n", $markdown);
        self::assertStringEndsWith("| Method | Path | Action | Profiles allowed | Fresh password |\n|---|---|---|---|---|\n| GET | `/api/me` " .
            "| `me.read` | ROLE_ADMIN, ROLE_EDITORIAL, ROLE_CONTACT, ROLE_CUSTOMER | read |\n", $markdown);
    }

    /** @param string|list<string>|null $action */
    private function operation(string $path, string $method, string|array|null $action, bool|string|null $fresh = null): Route
    {
        $defaults = ['_controller' => 'api_platform.action.placeholder', '_api_resource_class' => 'App\Fixture\Resource'];

        if (null !== $fresh) {
            $defaults[ActionMatrix::FRESH] = $fresh;
        }

        return new Route($path, null === $action ? $defaults : $defaults + [ActionMatrix::ACTION => $action], methods: [$method]);
    }

    /**
     * @param array<string, Route> $routes
     *
     * @return array{rows: list<Row>, project: list<Row>, problems: list<string>}
     */
    private function matrix(array $routes): array
    {
        $collection = new RouteCollection();

        foreach ($routes as $name => $route) {
            $collection->add($name, $route);
        }

        $catalog = new CorePermissionCatalog();

        return new ActionMatrix(new ProfilesAllowed($catalog, $catalog))->of($collection);
    }
}
