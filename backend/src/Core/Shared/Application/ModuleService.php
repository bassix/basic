<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** @phpstan-type Declaration array{project:bool, kind:string, provider:string, required:bool, health:string, ready:string, timeout:int, links:list<string>, group:?string, port:?int, egress:bool} */
final readonly class ModuleService
{
    private const array FIELDS = ['kind', 'provider', 'required', 'health', 'ready', 'timeout', 'links', 'group', 'port', 'egress'];

    /** @param Declaration $declaration */
    public function __construct(public string $module, public string $name, public array $declaration)
    {
    }

    /** @return array<string, Declaration> */
    public static function declarations(string $module, mixed $services, bool $privacy, bool $externalOnly = false): array
    {
        if (!\is_array($services)) {
            throw new \InvalidArgumentException("The services of $module must be a mapping.");
        }
        $result = [];

        foreach ($services as $name => $entry) {
            if (!self::identifier($name)) {
                throw new \InvalidArgumentException("Invalid service name for $module. Use a lowercase letter followed by up to 23 lowercase letters or digits.");
            }
            $at = "Service $module.$name";

            if (!\is_array($entry) || [] !== array_diff(array_keys($entry), self::FIELDS)) {
                throw new \InvalidArgumentException("$at has an unknown service key or is not a mapping.");
            }
            $entry += ['required' => true, 'health' => '/health', 'ready' => '/ready', 'timeout' => 5, 'links' => [], 'egress' => false];
            $kind = $entry['kind'] ?? null;
            $provider = $entry['provider'] ?? null;

            if (!\in_array($kind, ['external', 'brought'], true)) {
                throw new \InvalidArgumentException("$at needs kind external or brought.");
            }

            if ($externalOnly && 'external' !== $kind) {
                throw new \InvalidArgumentException("$at must be external when added to a starter module by a project.");
            }

            if (!\in_array($provider, ['own', 'third_party'], true)) {
                throw new \InvalidArgumentException("$at needs provider own or third_party.");
            }

            if ('third_party' === $provider && !$privacy) {
                throw new \InvalidArgumentException("$at cannot use provider third_party with privacy: none.");
            }

            if (!\is_bool($entry['required']) || !\is_bool($entry['egress'])) {
                throw new \InvalidArgumentException("$at needs booleans for required and egress.");
            }

            if (!self::path($entry['health']) || !self::path($entry['ready'])) {
                throw new \InvalidArgumentException("$at needs local paths for health and ready.");
            }

            if (!\is_int($entry['timeout']) || $entry['timeout'] < 1 || $entry['timeout'] > 120) {
                throw new \InvalidArgumentException("$at needs a timeout of 1 to 120 seconds.");
            }
            $links = $entry['links'];

            if (!\is_array($links) || !array_is_list($links)
                || array_any($links, static fn (mixed $link): bool => !\in_array($link, ['web', 'api', 'docs'], true))
                || $links !== array_unique($links)) {
                throw new \InvalidArgumentException("$at accepts only distinct links from web, api and docs.");
            }

            if (array_key_exists('group', $entry) && !self::identifier($entry['group'])) {
                throw new \InvalidArgumentException("$at needs a valid group name.");
            }

            if ('brought' === $kind && !isset($entry['port'])) {
                throw new \InvalidArgumentException("$at needs a port for its stack address.");
            }

            if (array_key_exists('port', $entry) && (!\is_int($entry['port']) || $entry['port'] < 1 || $entry['port'] > 65535)) {
                throw new \InvalidArgumentException("$at needs a port from 1 to 65535.");
            }
            $result[$name] = [
                'project' => $externalOnly || ProjectNamespace::reserves($module), 'kind' => $kind, 'provider' => $provider, 'required' => $entry['required'],
                'health'  => $entry['health'], 'ready' => $entry['ready'], 'timeout' => $entry['timeout'],
                'links'   => $links, 'group' => $entry['group'] ?? null, 'port' => $entry['port'] ?? null, 'egress' => $entry['egress'],
            ];
        }

        return $result;
    }

    /** @return list<string> */
    public function addressKeys(): array
    {
        $prefix = $this->prefix();
        $keys = 'external' === $this->declaration['kind'] ? [$prefix . '_URL'] : [];

        foreach ($this->declaration['links'] as $link) {
            $keys[] = $prefix . '_LINK_' . strtoupper($link);
        }

        return $keys;
    }

    public function tokenKey(): string
    {
        return $this->prefix() . '_TOKEN';
    }

    public function broughtAddress(): ?string
    {
        if ('brought' !== $this->declaration['kind']) {
            return null;
        }
        $host = str_replace('_', '-', $this->module . '-' . $this->name);

        return 'http://' . $host . ':' . $this->declaration['port'];
    }

    private function prefix(): string
    {
        return ($this->declaration['project'] ? 'PROJECT_' : 'APP_SERVICE_') . strtoupper($this->module . '_' . $this->name);
    }

    /** @phpstan-assert-if-true string $value */
    private static function identifier(mixed $value): bool
    {
        return \is_string($value) && 1 === preg_match('/^[a-z][a-z0-9]{0,23}$/D', $value);
    }

    /** @phpstan-assert-if-true string $value */
    private static function path(mixed $value): bool
    {
        return \is_string($value) && \strlen($value) <= 255 && 1 === preg_match('~^/(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_-]*$~D', $value);
    }
}
