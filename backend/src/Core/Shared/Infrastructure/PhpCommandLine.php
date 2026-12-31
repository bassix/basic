<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure;

use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * The PHP program that starts a second process. In a web request PHP_BINARY is PHP-FPM, which runs no script, so there it is
 * the command line PHP of the same installation, or the one that the setting PHP_CLI_PATH names (#3124).
 */
final readonly class PhpCommandLine
{
    /** For the certificates, the libraries and the configuration of PHP. Everything else in the environment stays here. */
    private const array ENVIRONMENT = ['PATH', 'TMPDIR', 'TZ', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'PHPRC', 'PHP_INI_SCAN_DIR', 'LD_LIBRARY_PATH'];

    public function __construct(#[Autowire('%env(default::PHP_CLI_PATH)%')] private ?string $configured = null, private string $sapi = \PHP_SAPI, private string $folder = \PHP_BINDIR)
    {
    }

    public function path(): string
    {
        return match (true) {
            null !== $this->configured && '' !== $this->configured => $this->configured,
            'cli' === $this->sapi                                  => \PHP_BINARY,
            // Several versions can share a folder, and `php` alone may be another one.
            @is_executable($this->versioned()) => $this->versioned(),
            default                            => $this->folder . '/php',
        };
    }

    /**
     * PHP with its usual configuration, because an extension such as posix can be a module that only the configuration loads.
     * Nothing that the configuration adds may speak or run before the program.
     *
     * @return list<string>
     */
    public function command(string ...$arguments): array
    {
        return [$this->path(), '-d', 'display_errors=0', '-d', 'display_startup_errors=0', '-d', 'log_errors=0', '-d', 'auto_prepend_file=', '-d', 'auto_append_file=', ...array_values($arguments)];
    }

    /** @return array<string, string> */
    public static function environment(): array
    {
        $values = [];

        foreach (self::ENVIRONMENT as $name) {
            $value = getenv($name);

            if (\is_string($value)) {
                $values[$name] = $value;
            }
        }

        return $values;
    }

    private function versioned(): string
    {
        return $this->folder . '/php' . \PHP_MAJOR_VERSION . '.' . \PHP_MINOR_VERSION;
    }
}
