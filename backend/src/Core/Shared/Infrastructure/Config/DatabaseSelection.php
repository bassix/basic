<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Config;

/**
 * Resolves the database engine selected with DB=mariadb|postgres|sqlite.
 *
 * DATABASE_URL is never committed. The Docker entrypoint derives it from DB; for a native run (symfony serve,
 * composer test) it is derived here when the environment does not provide one. A DATABASE_URL that is already set
 * wins, but it must belong to the selected engine.
 *
 * The URL reaches Doctrine unchanged: a percent sign in it is part of a URL-encoded credential, never a container
 * parameter (#2283). The one placeholder that exists, the project directory of the SQLite form, is replaced here. Another
 * one is refused: SQLite would otherwise create a new, empty database file under its name.
 */
final class DatabaseSelection
{
    public const string DEFAULT_ENGINE = 'sqlite';

    private const string DEFAULT_SQLITE_PATH = 'var/data/basic.sqlite';

    private const string PROJECT_DIR_PLACEHOLDER = '%kernel.project_dir%';

    /** @var array<string, string> engine => directory below migrations/ */
    private const array MIGRATION_DIRECTORIES = [
        'mariadb'  => 'mariadb',
        'postgres' => 'postgresql',
        'sqlite'   => 'sqlite',
    ];

    /** @var array<string, list<string>> engine => accepted DATABASE_URL schemes */
    private const array SCHEMES = [
        'mariadb'  => ['mysql'],
        'postgres' => ['postgresql', 'postgres', 'pgsql'],
        'sqlite'   => ['sqlite'],
    ];

    /**
     * Exports DATABASE_URL (when missing) and DB_MIGRATIONS_DIR to the process environment, and LOCK_DSN when it names the
     * SQLite file by the placeholder.
     */
    public static function apply(string $projectDir): void
    {
        // The real process environment wins over values Dotenv put into $_SERVER (the built-in PHP server and
        // php-fpm with clear_env hide it from $_SERVER).
        $env = getenv() + $_SERVER + $_ENV;
        $engine = self::engine($env);
        $url = $env['DATABASE_URL'] ?? '';
        $url = \is_string($url) ? str_replace(self::PROJECT_DIR_PLACEHOLDER, $projectDir, $url) : '';

        if ('' === $url) {
            $url = self::url($engine, $env, $projectDir);
        }

        self::assertMatchesEngine($engine, $url);
        // Without the project directory: a percent sign in its name is no placeholder.
        self::assertNoPlaceholder('DATABASE_URL', str_replace($projectDir, '', $url));

        $directory = self::MIGRATION_DIRECTORIES[$engine];
        $_SERVER['DB'] = $_ENV['DB'] = $engine;
        $_SERVER['DATABASE_URL'] = $_ENV['DATABASE_URL'] = $url;
        $_SERVER['DB_MIGRATIONS_DIR'] = $_ENV['DB_MIGRATIONS_DIR'] = $directory;
        $lock = $env['LOCK_DSN'] ?? '';

        if (\is_string($lock) && str_contains($lock, '%')) {
            $lock = str_replace(self::PROJECT_DIR_PLACEHOLDER, $projectDir, $lock);
            self::assertNoPlaceholder('LOCK_DSN', str_replace($projectDir, '', $lock));
            $_SERVER['LOCK_DSN'] = $_ENV['LOCK_DSN'] = $lock;
        }
    }

    /**
     * @param array<string, mixed> $env
     */
    public static function engine(array $env): string
    {
        $value = $env['DB'] ?? '';
        $engine = '' === $value || !\is_string($value) ? self::DEFAULT_ENGINE : $value;

        if (!isset(self::MIGRATION_DIRECTORIES[$engine])) {
            throw new \InvalidArgumentException(\sprintf('Unknown DB "%s", expected one of: %s.', $engine, implode(', ', array_keys(self::MIGRATION_DIRECTORIES))));
        }

        return $engine;
    }

    /**
     * @param array<string, mixed> $env
     */
    public static function url(string $engine, array $env, string $projectDir): string
    {
        $value = static fn (string $name, string $default): string => \is_string($env[$name] ?? null) && '' !== $env[$name] ? $env[$name] : $default;

        if ('sqlite' === $engine) {
            $path = $value('SQLITE_PATH', self::DEFAULT_SQLITE_PATH);
            $path = str_starts_with($path, '/') ? $path : $projectDir . '/' . $path;
            $directory = \dirname($path);

            if (!is_dir($directory) && !@mkdir($directory, 0o775, true) && !is_dir($directory)) {
                throw new \RuntimeException(\sprintf('Cannot create the SQLite directory "%s".', $directory));
            }

            return 'sqlite:///' . $path;
        }

        if ('mariadb' === $engine) {
            return \sprintf(
                'mysql://%s:%s@%s:%s/%s?serverVersion=11.4.0-MariaDB&charset=utf8mb4',
                rawurlencode($value('DB_USER', 'basic')),
                rawurlencode($value('DB_PASSWORD', '')),
                $value('DB_HOST', 'mariadb'),
                $value('DB_INTERNAL_PORT', '3306'),
                rawurlencode($value('DB_NAME', 'basic')),
            );
        }

        return \sprintf(
            'postgresql://%s:%s@%s:%s/%s?serverVersion=17&charset=utf8',
            rawurlencode($value('PG_USER', 'basic')),
            rawurlencode($value('PG_PASSWORD', '')),
            $value('PG_HOST', 'postgres'),
            $value('PG_INTERNAL_PORT', '5432'),
            rawurlencode($value('PG_NAME', 'basic')),
        );
    }

    /**
     * A percent sign is allowed where it starts an encoded character (`%40`) and nowhere else, so the name of any container
     * parameter is found and not only of those we know. In the address of a server the sign that closes a name stands before a
     * delimiter, which is never such a character. In a SQLite path a letter can follow (`%db_name%backup`): it decodes to
     * bytes that are no text. The message names the key, never the value.
     */
    private static function assertNoPlaceholder(string $key, string $value): void
    {
        $encoded = 1 !== preg_match('/%(?![0-9A-Fa-f]{2})/', $value);
        $text = !str_starts_with(strtolower($value), 'sqlite') || 1 === preg_match('//u', rawurldecode($value));

        if (!$encoded || !$text) {
            throw new \InvalidArgumentException(\sprintf('%s holds a placeholder that is not supported; only %s is.', $key, self::PROJECT_DIR_PLACEHOLDER));
        }
    }

    private static function assertMatchesEngine(string $engine, string $url): void
    {
        $scheme = strtolower((string) strstr($url, ':', true));

        if (!\in_array($scheme, self::SCHEMES[$engine], true)) {
            throw new \InvalidArgumentException(\sprintf('DATABASE_URL does not match DB=%s.', $engine));
        }
    }
}
