<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/**
 * The one classification of a request path into the customer area (plan 31, R-31-11). The firewalls, the choice of the
 * session cookie and table, the action guard, the origin check and `no-store` all ask this class, so they cannot
 * disagree about a path.
 *
 * The path is split at its slashes first and each segment is decoded on its own: `/api/%63ustomer/me` is the customer
 * area, `/api/customers` and `/api/customer%2F..` are not (AK-31-05). The router decodes the whole path instead, so an
 * encoded slash could still reach a customer route from outside the area; `shadows()` names such a path and
 * `CustomerAreaGate` answers it with 404 before anything else runs.
 */
final class RequestArea
{
    public const string CUSTOMER = '/api/customer';

    /** No session, no account: the customer_links firewall (R-31-32). */
    public const string ANONYMOUS = 'anonymous';

    /** The customer firewall without an access rule: an existing session is restored, none is started. */
    public const string DISCOVERY = 'discovery';

    /** Answered by the customer firewall itself: sign-in and sign-out. */
    public const string FIREWALL = 'firewall';

    /**
     * The rows of plan 31, section 6.1 that carry no action, by method and path below the area. Every other route of
     * the area needs a signed-in customer account and exactly one action (R-31-14, R-31-22).
     */
    private const array OPEN = [
        'POST register'          => self::ANONYMOUS,
        'POST confirm/check'     => self::ANONYMOUS,
        'POST confirm'           => self::ANONYMOUS,
        'POST password/forgot'   => self::ANONYMOUS,
        'POST password/check'    => self::ANONYMOUS,
        'POST password/reset'    => self::ANONYMOUS,
        'POST invitation/check'  => self::ANONYMOUS,
        'POST invitation/accept' => self::ANONYMOUS,
        'GET session'            => self::DISCOVERY,
        'POST email/check'       => self::DISCOVERY,
        'POST email/confirm'     => self::DISCOVERY,
        'POST login'             => self::FIREWALL,
        'POST logout'            => self::FIREWALL,
    ];

    /** @param string $path the path as the request carries it (`Request::getPathInfo()`), not decoded */
    public static function isCustomer(string $path): bool
    {
        return null !== self::below($path);
    }

    /** A path outside the area that the router would still read as one of the area's, through an encoded slash. */
    public static function shadows(string $path): bool
    {
        return null === self::below($path) && 1 === preg_match('~^/api/customer(?:/|$)~D', rawurldecode($path));
    }

    /** One of the eight anonymous rows, whatever the method: such a path never restores a session (R-31-32). */
    public static function isAnonymous(string $path): bool
    {
        return self::ANONYMOUS === (self::OPEN['POST ' . (self::below($path) ?? '')] ?? null);
    }

    /** The kind of an open row (`ANONYMOUS`, `DISCOVERY`, `FIREWALL`), or null for every other method and path. */
    public static function openRow(string $method, string $path): ?string
    {
        $below = self::below($path);
        // The router serves HEAD with the route of GET, so it is the same row.
        $method = 'HEAD' === strtoupper($method) ? 'GET' : strtoupper($method);

        return null === $below ? null : self::OPEN[$method . ' ' . $below] ?? null;
    }

    /** The sign-out of the area, as the firewall reads it: the path decoded, whatever its spelling. */
    public static function signsOut(string $method, string $path): bool
    {
        return 'POST' === strtoupper($method) && 'logout' === self::below($path);
    }

    /** @return array<string, string> kind by "METHOD /api/customer/..." of every open row */
    public static function openRows(): array
    {
        $rows = [];

        foreach (self::OPEN as $row => $kind) {
            [$method, $below] = explode(' ', $row, 2);
            $rows[$method . ' ' . self::CUSTOMER . '/' . $below] = $kind;
        }

        return $rows;
    }

    /** The decoded path below the area (`''` for the area itself), or null outside it. */
    private static function below(string $path): ?string
    {
        $segments = explode('/', $path, 4);

        if (\count($segments) < 3 || '' !== $segments[0] || 'api' !== rawurldecode($segments[1]) || 'customer' !== rawurldecode($segments[2])) {
            return null;
        }

        return rawurldecode($segments[3] ?? '');
    }
}
