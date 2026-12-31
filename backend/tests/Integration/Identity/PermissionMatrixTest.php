<?php

declare(strict_types=1);

namespace App\Tests\Integration\Identity;

use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Presentation\Security\ActionMatrix;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\ProjectNamespace;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Routing\Route;
use Symfony\Component\Routing\RouterInterface;

/**
 * R-32-39: `docs/permissions.md` is the generated matrix of the application's routes, every operation under
 * `/api/admin/**` and `/api/me**` carries exactly one catalogued action, and the matrix and the OpenAPI export
 * `docs/api/openapi.json` name the same operations. The operations of a build-out's own modules (R-42-13) are a
 * matrix of their own, `docs/project/permissions.md`, and leave the starter's documents alone; the build-out's export
 * `docs/project/api/openapi.json` names the same ones.
 *
 * @phpstan-import-type Row from ActionMatrix
 */
#[Group('critical')]
final class PermissionMatrixTest extends KernelTestCase
{
    public function testEveryGuardedOperationDeclaresExactlyOneCataloguedAction(): void
    {
        self::bootKernel();

        $matrix = $this->matrix();
        self::assertSame([], $matrix['problems']);

        foreach ($matrix['rows'] as $row) {
            if (!in_array($row['method'], ['GET', 'HEAD', 'OPTIONS'], true)) {
                self::assertNotNull($row['fresh'], $row['method'] . ' ' . $row['path']);
            }
        }
    }

    public function testAnActionOfAModuleThatIsOffStaysCatalogued(): void
    {
        self::bootKernel();
        self::getContainer()->get(ModuleStates::class)->save('newsletter', false);

        $matrix = $this->matrix();
        self::assertSame([], $matrix['problems']);
        $campaigns = array_values(array_filter($matrix['rows'], static fn (array $row): bool => 'newsletter.campaigns.read' === $row['action']));
        self::assertNotSame([], $campaigns);
        self::assertSame(['ROLE_ADMIN', 'ROLE_EDITORIAL'], $campaigns[0]['profiles'], 'The row names who holds the action once the module is on.');
    }

    public function testTheCommittedMatrixMatchesAFreshDump(): void
    {
        $kernel = self::bootKernel();
        $file = tempnam(sys_get_temp_dir(), 'basic-permissions-');
        self::assertIsString($file);

        try {
            $command = new CommandTester(new Application($kernel)->find('app:permissions:dump'));
            self::assertSame(0, $command->execute(['--output' => $file]));
            self::assertFileEquals($kernel->getProjectDir() . '/../docs/permissions.md', $file, 'Run bin/console app:permissions:dump.');
        } finally {
            unlink($file);
        }
    }

    public function testAccountActionsRemainAvailableWhileCustomerInvitationsAreWithheld(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $container->get(ModuleStates::class)->save('customers', false);
        $matrix = $this->matrix();
        $export = array_values(array_filter($matrix['rows'], static fn (array $row): bool => 'account.export' === $row['action']));
        $invitation = array_values(array_filter($matrix['rows'], static fn (array $row): bool => 'customers.invite' === $row['action']));

        self::assertSame([], $matrix['problems']);
        self::assertCount(1, $export);
        self::assertSame(['ROLE_ADMIN', 'ROLE_EDITORIAL', 'ROLE_CONTACT', 'ROLE_CUSTOMER'], $export[0]['profiles']);
        self::assertCount(1, $invitation);
        self::assertSame(['ROLE_ADMIN'], $invitation[0]['profiles']);
        $permissions = $container->get(PermissionCatalog::class);
        self::assertSame([
            'account.access', 'account.close', 'account.export', 'me.email', 'me.password', 'me.read', 'me.update',
        ], $permissions->actionsFor(Profile::Customer));
        self::assertNotContains('customers.invite', $permissions->actionsFor(Profile::Admin));
    }

    public function testAnAdminOperationOfABuildOutLeavesTheStarterMatrixAsCommitted(): void
    {
        $kernel = self::bootKernel();
        $routes = clone self::getContainer()->get(RouterInterface::class)->getRouteCollection();
        $routes->add('project_probe_items', new Route('/api/admin/project/probe/items', [ActionMatrix::ACTION => 'users.read'], methods: ['GET']));
        $matrix = self::getContainer()->get(ActionMatrix::class)->of($routes);

        self::assertStringEqualsFile($kernel->getProjectDir() . '/../docs/permissions.md', ActionMatrix::markdown($matrix['rows']));
        self::assertContains('/api/admin/project/probe/items', array_column($matrix['project'], 'path'));
        $projectRow = '| GET | `/api/admin/project/probe/items` | `users.read` | ROLE_ADMIN | read |';
        self::assertStringContainsString($projectRow, ActionMatrix::projectMarkdown($matrix['project']));
        $undocumented = array_diff($this->operations($matrix['project']), $this->documented($this->export(), ofProjectModules: true));
        self::assertSame(['GET /api/admin/project/probe/items'], array_values($undocumented), 'An operation the export does not document is found.');
    }

    public function testTheCommittedProjectMatrixMatchesTheOperationsOfTheProjectModules(): void
    {
        $kernel = self::bootKernel();
        $file = $kernel->getProjectDir() . '/../docs/project/permissions.md';
        $operations = $this->matrix()['project'];

        if ([] === $operations) {
            self::assertFileDoesNotExist($file, 'No project module has an operation: remove the stale project matrix.');

            return;
        }
        self::assertStringEqualsFile($file, ActionMatrix::projectMarkdown($operations), 'Run bin/console app:permissions:dump.');
    }

    public function testTheMatrixAndTheOpenApiExportNameTheSameOperations(): void
    {
        self::bootKernel();
        $matrix = $this->matrix();

        self::assertNotEmpty($matrix['rows']);
        self::assertSame($this->documented('/docs/api/openapi.json', ofProjectModules: false), $this->operations($matrix['rows']));
        self::assertSame($this->documented($this->export(), ofProjectModules: true), $this->operations($matrix['project']));
    }

    /** A build-out (.starter.lock) owns its export, which also documents the operations of its modules (#1129). */
    private function export(): string
    {
        $buildOut = is_file(self::$kernel?->getProjectDir() . '/../.starter.lock');

        return $buildOut ? '/docs/project/api/openapi.json' : '/docs/api/openapi.json';
    }

    /** @return list<string> the guarded operations an export documents, sorted: those of project modules or the others */
    private function documented(string $export, bool $ofProjectModules): array
    {
        $document = json_decode((string) file_get_contents(self::$kernel?->getProjectDir() . '/..' . $export), true, 512, \JSON_THROW_ON_ERROR);
        self::assertIsArray($document);
        $documented = [];

        foreach ($document['paths'] as $path => $operations) {
            if (ActionMatrix::guards($path) && $ofProjectModules === ProjectNamespace::ownsPath($path)) {
                foreach (array_keys($operations) as $method) {
                    $operation = strtoupper((string) $method) . ' ' . $path;

                    if ('/api/admin/modules/{id}/settings' === $path) {
                        // One OpenAPI path covers disjoint route requirements. Compare every guarded action.
                        $actions = $operations[$method]['x-module-actions'];
                        $expected = ['contact', 'comments', 'blog', 'customers', 'statistics'];

                        if ('get' === $method) {
                            $expected[] = 'newsletter';
                        }
                        self::assertSame($expected, array_keys($actions));

                        foreach (array_unique($actions) as $action) {
                            $documented[] = $operation . ' ' . $action;
                        }
                    } else {
                        $documented[] = $operation;
                    }
                }
            }
        }
        sort($documented);

        return $documented;
    }

    /**
     * @param list<Row> $rows
     *
     * @return list<string> sorted
     */
    private function operations(array $rows): array
    {
        $operations = array_map(static fn (array $row): string => $row['method'] . ' ' . $row['path']
            . ('/api/admin/modules/{id}/settings' === $row['path'] ? ' ' . $row['action'] : ''), $rows);
        sort($operations);

        return $operations;
    }

    /** @return array{rows: list<Row>, project: list<Row>, problems: list<string>} */
    private function matrix(): array
    {
        return self::getContainer()->get(ActionMatrix::class)->of(self::getContainer()->get(RouterInterface::class)->getRouteCollection());
    }
}
