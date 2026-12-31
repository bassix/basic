<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Security;

use App\Core\Identity\Application\PrincipalActions;
use App\Core\Identity\Application\ProfilesAllowed;
use App\Core\Shared\Application\ProjectNamespace;
use App\Core\Shared\Application\RequestArea;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;
use Symfony\Component\Routing\Route;
use Symfony\Component\Routing\RouteCollection;

/**
 * The permission matrix of R-32-39, read from the routes: every operation under `/api/admin/**`, `/api/me**` and `/api/login/confirm` declares
 * exactly one catalogued action as the route default `_action` (API Platform: `defaults: ['_action' => 'users.read']`
 * on the operation; a Symfony route: `defaults: ['_action' => …]`). `docs/permissions.md` is this matrix as Markdown;
 * the operations of a build-out's own modules (R-42-13) form a matrix of their own, `docs/project/permissions.md`, so
 * a build-out never changes the starter's document.
 *
 * The customer area (plan 31, section 6.1, R-31-14) is listed apart: a route there is one of the open rows (anonymous,
 * discovery, firewall-handled) and declares no action, or it declares exactly one action that a customer account
 * holds. Its rows name the kind of principal in `profiles` ("customer account") or the kind of the open row.
 *
 * @phpstan-type Row array{method: string, path: string, action: string, profiles: list<string>, fresh: bool|string|null}
 */
final readonly class ActionMatrix
{
    /** Route default (and so request attribute) that names the action of an operation. */
    public const string ACTION = '_action';

    /** Compiled route default owned by the operation, beside its permission. */
    public const string FRESH = '_fresh_password';

    private const string GUARDED = '~^/api/(?:admin|me|login/confirm|account/(?:export|close))(?:/|$)~';

    /** @param iterable<PrincipalActions> $principals the principals that hold actions without a staff profile */
    public function __construct(
        private ProfilesAllowed $profilesAllowed,
        #[AutowireIterator(PrincipalActions::TAG)]
        private iterable $principals = [],
    ) {
    }

    public static function fresh(mixed $declared): bool|string|null
    {
        return is_bool($declared) || in_array($declared, ['media_bulk', 'page_bulk', 'comment_bulk'], true) ? $declared : null;
    }

    public static function guards(string $path): bool
    {
        return 1 === preg_match(self::GUARDED, $path);
    }

    /**
     * A request of the customer area that needs a signed-in customer account: every method and path there that is not
     * one of the open rows of plan 31, section 6.1. Such a route without an action is refused (fail closed).
     *
     * @param string $path the path as the request carries it, not decoded
     */
    public static function guardsCustomer(string $method, string $path): bool
    {
        return RequestArea::isCustomer($path) && null === RequestArea::openRow($method, $path);
    }

    /** The declared action, or null when the defaults carry none or anything but one non-empty string. */
    public static function actionOf(mixed $declared): ?string
    {
        return \is_string($declared) && '' !== $declared ? $declared : null;
    }

    /** @return array{rows: list<Row>, project: list<Row>, customer: list<Row>, problems: list<string>} starter rows, project rows, rows of the customer area, problems of all */
    public function of(RouteCollection $routes): array
    {
        $rows = [];
        $customer = [];
        $problems = [];

        foreach ($routes->all() as $name => $route) {
            $path = preg_replace('~\.\{_format\}$~', '', $route->getPath()) ?? $route->getPath();

            if (RequestArea::isCustomer($path)) {
                [$found, $faults] = $this->customerRows($name, $path, $route);
                $customer = [...$customer, ...$found];
                $problems = [...$problems, ...$faults];

                continue;
            }

            if (!self::guards($path)) {
                continue;
            }
            $action = self::actionOf($route->getDefault(self::ACTION));
            $profiles = null === $action ? [] : ($this->profilesAllowed)($action);

            if (null === $action) {
                $problems[] = \sprintf('Route "%s" (%s) must declare exactly one action as a string in "%s".', $name, $path, self::ACTION);
            } elseif ([] === $profiles) {
                $problems[] = \sprintf('Route "%s" (%s) declares "%s", which no profile of the catalog grants.', $name, $path, $action);
            }

            foreach ([] === $route->getMethods() ? ['ANY'] : $route->getMethods() as $method) {
                $fresh = in_array($method, ['GET', 'HEAD', 'OPTIONS'], true) ? null : self::fresh($route->getDefault(self::FRESH));

                if (!in_array($method, ['GET', 'HEAD', 'OPTIONS'], true) && null === $fresh) {
                    $problems[] = sprintf('Route "%s" (%s %s) needs an explicit _fresh_password route default.', $name, $method, $path);
                }

                if ('media_bulk' === $fresh && ('POST' !== $method || '/api/admin/media/bulk' !== $path)) {
                    $problems[] = sprintf('Route "%s" (%s %s) may use media_bulk only on the legacy Media bulk operation.', $name, $method, $path);
                }

                if ('page_bulk' === $fresh && ('POST' !== $method || !in_array($path, ['/api/admin/pages/bulk', '/api/admin/contents/bulk'], true))) {
                    $problems[] = sprintf('Route "%s" may use page_bulk only on the Pages or Contents bulk operation.', $name);
                }

                if ('comment_bulk' === $fresh && ('POST' !== $method || '/api/admin/comments/bulk' !== $path)) {
                    $problems[] = sprintf('Route "%s" may use comment_bulk only on the Comments bulk operation.', $name);
                }
                $rows[] = ['method' => $method, 'path' => $path, 'action' => $action ?? '', 'profiles' => $profiles, 'fresh' => $fresh];
            }
        }
        usort($rows, static fn (array $a, array $b): int => [$a['path'], $a['method']] <=> [$b['path'], $b['method']]);
        usort($customer, static fn (array $a, array $b): int => [$a['path'], $a['method']] <=> [$b['path'], $b['method']]);
        $ofProject = static fn (array $row): bool => ProjectNamespace::ownsPath($row['path']);

        return [
            'rows'     => array_values(array_filter($rows, static fn (array $row): bool => !$ofProject($row))),
            'project'  => array_values(array_filter($rows, $ofProject)),
            'customer' => $customer,
            'problems' => $problems,
        ];
    }

    /**
     * @param list<Row> $rows
     * @param list<Row> $customer the rows of the customer area; none while the module `customer_account` is unavailable
     */
    public static function markdown(array $rows, array $customer = []): string
    {
        $intro = [
            '# Permissions',
            '',
            'Generated by `bin/console app:permissions:dump` from the `_action` and `_fresh_password` route defaults owned by operations under `/api/admin/**`, `/api/me**` and `/api/login/confirm` (R-32-39, catalog in 92 "Permissions"); do not edit by hand. Being signed in grants nothing by itself: an account that is not `active`, an action no profile holds and a route without an action are refused with 403 without data.',
            '',
            'Every `/api/admin/**` operation additionally requires `admin.access`. `ROLE_CUSTOMER` never grants it; ' .
            'All four profiles grant own-account access, export and profile actions independently of Customers. Only the Customer profile grants closure. ' .
            'The rows below reflect the configured module state; an action of a module that is off names the profiles ' .
            'that hold it once the module is on. The runtime module gate still applies.',
            '',
            'Starter modules reserve their action prefixes. The container rejects grants under those prefixes in `config/project/permissions.yaml`, including undeclared actions such as `newsletter.custom`. Switching a module off also removes extra grants under its prefixes. Shared Blog actions for Pages and existing privacy exceptions remain subject to their usual rules.',
        ];

        return self::document($intro, $rows) . self::customerArea($customer);
    }

    /** @param list<Row> $rows the operations of the build-out's own modules */
    public static function projectMarkdown(array $rows): string
    {
        $intro = [
            '# Permissions of the project modules',
            '',
            'Generated by `bin/console app:permissions:dump` from the operations of this project\'s own modules (R-42-13); do not edit by hand. ' .
            'The rules of the starter matrix `docs/permissions.md` hold here too: an operation needs its one action, an admin operation ' .
            '`admin.access` as well, and an action of a module that is off names the profiles that hold it once the module is on.',
        ];

        return self::document($intro, $rows);
    }

    /**
     * The rows of one route of the customer area and what is wrong with it (R-31-14).
     *
     * @return array{list<Row>, list<string>}
     */
    private function customerRows(string $name, string $path, Route $route): array
    {
        $rows = $problems = [];
        $action = self::actionOf($route->getDefault(self::ACTION));
        $methods = $route->getMethods();

        if ([] === $methods) {
            return [[], [\sprintf('Route "%s" (%s) must name its methods: every row of the customer area is one method and path.', $name, $path)]];
        }

        foreach ($methods as $method) {
            $kind = RequestArea::openRow($method, $path);
            $read = \in_array($method, ['GET', 'HEAD', 'OPTIONS'], true);

            if (null !== $kind) {
                if (null !== $action || null !== $route->getDefault(self::ACTION)) {
                    $problems[] = \sprintf('Route "%s" (%s %s) is a row without an action (%s) and must not declare one.', $name, $method, $path, $kind);
                }
                $rows[] = ['method' => $method, 'path' => $path, 'action' => '', 'profiles' => [$kind], 'fresh' => null];

                continue;
            }
            $holders = null === $action ? [] : $this->holders($action);
            $fresh = $read ? null : self::fresh($route->getDefault(self::FRESH));

            if (null === $action) {
                $problems[] = \sprintf('Route "%s" (%s %s) must declare exactly one action as a string in "%s": it is none of the anonymous, discovery or firewall-handled rows.', $name, $method, $path, self::ACTION);
            } elseif ([] === $holders) {
                $problems[] = \sprintf('Route "%s" (%s %s) declares "%s", which no customer account holds.', $name, $method, $path, $action);
            }

            if (!$read && !\is_bool($fresh)) {
                $problems[] = \sprintf('Route "%s" (%s %s) needs an explicit _fresh_password route default.', $name, $method, $path);
            }
            $rows[] = ['method' => $method, 'path' => $path, 'action' => $action ?? '', 'profiles' => $holders, 'fresh' => $fresh];
        }

        return [$rows, $problems];
    }

    /** @return list<string> the kinds of principal that hold the action without a staff profile */
    private function holders(string $action): array
    {
        $holders = [];

        foreach ($this->principals as $source) {
            if (\in_array($action, $source->declared(), true)) {
                $holders[] = $source->principal();
            }
        }

        return $holders;
    }

    /** @param list<Row> $rows */
    private static function customerArea(array $rows): string
    {
        if ([] === $rows) {
            return '';
        }
        $lines = [
            '',
            '## Customer area',
            '',
            'Every route under `/api/customer/**`. A row without an action is anonymous, a discovery or answered by the customer firewall; every other row needs a signed-in customer account, which holds its actions only while the account is active and the module `customer_account` is on. No staff profile grants them here and no customer account holds `admin.access`.',
            '',
            '| Method | Path | Action | Principal or kind | Fresh password |',
            '|---|---|---|---|---|',
        ];

        foreach ($rows as $row) {
            $fresh = match (true) {
                '' === $row['action']   => 'n/a',
                true === $row['fresh']  => 'yes',
                false === $row['fresh'] => 'no',
                default                 => 'read',
            };
            $lines[] = \sprintf('| %s | `%s` | %s | %s | %s |', $row['method'], $row['path'], '' === $row['action'] ? 'none' : '`' . $row['action'] . '`', implode(', ', $row['profiles']), $fresh);
        }

        return implode("\n", $lines) . "\n";
    }

    /**
     * @param list<string> $intro
     * @param list<Row>    $rows
     */
    private static function document(array $intro, array $rows): string
    {
        $lines = [...$intro, '', '| Method | Path | Action | Profiles allowed | Fresh password |', '|---|---|---|---|---|'];

        foreach ($rows as $row) {
            $fresh = match ($row['fresh']) {
                true    => 'yes',
                false   => 'no',
                null    => 'read',
                default => $row['fresh'],
            };
            $lines[] = \sprintf('| %s | `%s` | `%s` | %s | %s |', $row['method'], $row['path'], $row['action'], implode(', ', $row['profiles']), $fresh);
        }

        return implode("\n", $lines) . "\n";
    }
}
