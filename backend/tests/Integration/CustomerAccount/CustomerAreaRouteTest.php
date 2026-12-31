<?php

declare(strict_types=1);

namespace App\Tests\Integration\CustomerAccount;

use App\Core\Identity\Presentation\Security\ActionMatrix;
use App\Core\Shared\Application\RequestArea;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\TodayKernel;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Routing\RouterInterface;

/**
 * Plan 31, R-31-30 and R-31-31 (AK-31-08): the route collection, the OpenAPI description, the `.http` collection and
 * the permission dump name the same routes under `/api/customer/**`, and each is exactly one row of the table of
 * section 6.1. The table is written out here with the issue that built each row; every row has to exist. R-31-85: while
 * the module is unavailable no such route exists.
 */
#[Group('critical')]
final class CustomerAreaRouteTest extends KernelTestCase
{
    /** Section 6.1: "METHOD path" => [kind, action, fresh password (null: read or not applicable), issue]. */
    private const array TABLE = [
        'POST /api/customer/register'               => [RequestArea::ANONYMOUS, null, null, 2512],
        'POST /api/customer/confirm/check'          => [RequestArea::ANONYMOUS, null, null, 2512],
        'POST /api/customer/confirm'                => [RequestArea::ANONYMOUS, null, null, 2512],
        'POST /api/customer/password/forgot'        => [RequestArea::ANONYMOUS, null, null, 2513],
        'POST /api/customer/password/check'         => [RequestArea::ANONYMOUS, null, null, 2513],
        'POST /api/customer/password/reset'         => [RequestArea::ANONYMOUS, null, null, 2513],
        'POST /api/customer/invitation/check'       => [RequestArea::ANONYMOUS, null, null, 2513],
        'POST /api/customer/invitation/accept'      => [RequestArea::ANONYMOUS, null, null, 2513],
        'GET /api/customer/session'                 => [RequestArea::DISCOVERY, null, null, 2508],
        'POST /api/customer/email/check'            => [RequestArea::DISCOVERY, null, null, 2510],
        'POST /api/customer/email/confirm'          => [RequestArea::DISCOVERY, null, null, 2510],
        'POST /api/customer/login'                  => [RequestArea::FIREWALL, null, null, 2508],
        'POST /api/customer/logout'                 => [RequestArea::FIREWALL, null, null, 2508],
        'POST /api/customer/login/confirm'          => ['customer account', 'account.access', false, 2509],
        'GET /api/customer/me'                      => ['customer account', 'account.access', null, 2510],
        'PATCH /api/customer/me'                    => ['customer account', 'account.update', false, 2510],
        'POST /api/customer/change-password'        => ['customer account', 'account.password', false, 2510],
        'POST /api/customer/email'                  => ['customer account', 'account.email', false, 2510],
        'GET /api/customer/devices'                 => ['customer account', 'account.access', null, 2509],
        'POST /api/customer/devices/{id}/end'       => ['customer account', 'account.update', true, 2509],
        'POST /api/customer/devices/end-others'     => ['customer account', 'account.update', true, 2509],
        'GET /api/customer/addresses'               => ['customer account', 'account.access', null, 2826],
        'POST /api/customer/addresses'              => ['customer account', 'account.update', false, 2826],
        'PATCH /api/customer/addresses/{id}'        => ['customer account', 'account.update', false, 2826],
        'DELETE /api/customer/addresses/{id}'       => ['customer account', 'account.update', false, 2826],
        'POST /api/customer/addresses/{id}/default' => ['customer account', 'account.update', false, 2826],
        'GET /api/customer/contacts'                => ['customer account', 'account.access', null, 2860],
        'POST /api/customer/contacts'               => ['customer account', 'account.update', false, 2860],
        'PATCH /api/customer/contacts/{id}'         => ['customer account', 'account.update', false, 2860],
        'DELETE /api/customer/contacts/{id}'        => ['customer account', 'account.update', false, 2860],
        'GET /api/customer/export'                  => ['customer account', 'account.export', null, 2511],
        'POST /api/customer/close'                  => ['customer account', 'account.close', false, 2511],
        'POST /api/customer/comments'               => ['customer account', 'account.access', false, 2511],
    ];

    public function testTheTableNamesEveryOpenRowOfTheClassifierAndNoRowTwice(): void
    {
        $open = array_filter(self::TABLE, static fn (array $row): bool => null === $row[1]);
        self::assertSame(RequestArea::openRows(), array_map(static fn (array $row): string => $row[0], $open), 'The classifier and the table name the same open rows in the same order.');

        foreach (self::TABLE as $row => [$kind, $action]) {
            [$method, $path] = explode(' ', $row);
            self::assertSame(null === $action, !ActionMatrix::guardsCustomer($method, $path), $row . ': guarded exactly when it carries an action.');
            self::assertSame(RequestArea::ANONYMOUS === $kind, RequestArea::isAnonymous($path) && null === $action, $row);
        }
    }

    public function testRoutesDescriptionCollectionAndDumpNameEveryRow(): void
    {
        self::bootKernel(['person' => true]);
        $routes = [];

        foreach (self::getContainer()->get(RouterInterface::class)->getRouteCollection()->all() as $name => $route) {
            // The path as the router holds it: a variant with a format suffix would be a route outside the table and
            // fail below as an extra one (R-31-30).
            $path = $route->getPath();

            if (!RequestArea::isCustomer($path) || str_starts_with($name, 'customer_area_probe')) {
                continue;
            }
            self::assertNotSame([], $route->getMethods(), $name . ': every row is one method and path.');

            foreach ($route->getMethods() as $method) {
                self::assertArrayNotHasKey($method . ' ' . $path, $routes, 'Registered twice: ' . $method . ' ' . $path);
                self::assertArrayHasKey($method . ' ' . $path, self::TABLE, 'A route that is no row of section 6.1.');
                $routes[$method . ' ' . $path] = $name;
            }
        }
        self::assertEqualsCanonicalizing(array_keys(self::TABLE), array_keys($routes), 'The routes are the rows of the table, no more and no less.');

        $described = [];

        foreach (self::getContainer()->get('api_platform.openapi.factory')->__invoke()->getPaths()->getPaths() as $path => $item) {
            foreach (['GET' => $item->getGet(), 'POST' => $item->getPost(), 'PUT' => $item->getPut(), 'PATCH' => $item->getPatch(), 'DELETE' => $item->getDelete()] as $method => $operation) {
                if (RequestArea::isCustomer($path) && null !== $operation) {
                    $described[] = $method . ' ' . $path;
                }
            }
        }
        self::assertEqualsCanonicalizing(array_keys(self::TABLE), $described, 'The API description names the same rows.');

        $collection = '';

        $files = glob(\dirname(__DIR__, 4) . '/docs/api/http/*/*.http');

        foreach (false === $files ? [] : $files as $file) {
            $collection .= file_get_contents($file);
        }
        preg_match_all('~^(GET|POST|PUT|PATCH|DELETE) \{\{base\}\}(/api/customer(?:/\S*)?)$~m', $collection, $matches, \PREG_SET_ORDER);
        $requested = array_values(array_unique(array_map(static fn (array $match): string => $match[1] . ' ' . preg_replace('~\{\{[^}]+\}\}~', '{id}', explode('?', $match[2])[0]), $matches)));
        self::assertEqualsCanonicalizing(array_keys(self::TABLE), $requested, 'The .http collection holds a request for each row and for nothing else.');

        $matrix = self::getContainer()->get(ActionMatrix::class)->of(self::getContainer()->get(RouterInterface::class)->getRouteCollection());
        $dumped = [];

        foreach ($matrix['customer'] as $row) {
            if (!str_contains($row['path'], '/_probe')) {
                $dumped[$row['method'] . ' ' . $row['path']] = [$row['profiles'][0] ?? '', '' === $row['action'] ? null : $row['action'], true === $row['fresh'] ? true : (false === $row['fresh'] ? false : null)];
            }
        }
        ksort($dumped);
        $tabled = array_map(static fn (array $row): array => [$row[0], $row[1], $row[2]], self::TABLE);
        ksort($tabled);
        self::assertSame($tabled, $dumped, 'The permission dump equals the table.');
        self::assertSame([], array_values(array_filter($matrix['problems'], static fn (string $problem): bool => str_contains($problem, '/api/customer') && !str_contains($problem, '/_probe'))));
        self::assertNotSame([], array_filter($matrix['problems'], static fn (string $problem): bool => str_contains($problem, '/api/customer/_probe/no-action')), 'The dump fails on a customer route without an action (R-31-14).');
        self::assertSame([], array_filter($matrix['rows'], static fn (array $row): bool => RequestArea::isCustomer($row['path'])), 'No customer route among the staff rows.');
    }

    public function testWhileTheModuleIsUnavailableNoCustomerRouteExists(): void
    {
        self::bootKernel(['person' => false]);

        foreach (self::getContainer()->get(RouterInterface::class)->getRouteCollection()->all() as $name => $route) {
            self::assertFalse(RequestArea::isCustomer($route->getPath()), $name);
            self::assertStringStartsNotWith('/api/customer/', $route->getPath(), $name);
        }

        foreach (array_keys(iterator_to_array(self::getContainer()->get('api_platform.openapi.factory')->__invoke()->getPaths()->getPaths())) as $path) {
            self::assertFalse(RequestArea::isCustomer((string) $path), (string) $path);
        }
        $matrix = self::getContainer()->get(ActionMatrix::class)->of(self::getContainer()->get(RouterInterface::class)->getRouteCollection());
        self::assertSame([], $matrix['customer'], 'The committed permission document of today has no customer section.');
    }

    /** The rows of section 6.3 that the customer area serves for registrations (R-31-43), and none of them today (R-31-106). */
    public function testTheRegistrationRoutesOfTheAdministrationCarryTheirActionAndStepUp(): void
    {
        foreach ([false, true] as $person) {
            self::ensureKernelShutdown();
            self::bootKernel(['person' => $person]);
            $rows = [];

            foreach (self::getContainer()->get(ActionMatrix::class)->of(self::getContainer()->get(RouterInterface::class)->getRouteCollection())['rows'] as $row) {
                if (str_starts_with($row['path'], '/api/admin/customer-registrations')) {
                    $rows[$row['method'] . ' ' . $row['path']] = [$row['action'], true === $row['fresh']];
                }
            }
            ksort($rows);
            self::assertSame($person ? [
                'DELETE /api/admin/customer-registrations/{id}'       => ['customers.delete', true],
                'GET /api/admin/customer-registrations'               => ['customers.read', false],
                'POST /api/admin/customer-registrations/{id}/restore' => ['customers.delete', true],
                'POST /api/admin/customer-registrations/{id}/trash'   => ['customers.delete', true],
            ] : [], $rows);
        }
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return true === ($options['person'] ?? null) ? new PersonKernel('test', true) : new TodayKernel('test', true);
    }
}
