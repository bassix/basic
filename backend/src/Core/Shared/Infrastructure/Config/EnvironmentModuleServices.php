<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Config;

use App\Core\Shared\Application\ModuleService;
use App\Core\Shared\Application\ModuleServiceRegistry;

/** @phpstan-import-type ModuleDefinition from ModuleManifest */
final readonly class EnvironmentModuleServices implements ModuleServiceRegistry
{
    /** @param array<string, ModuleDefinition> $definitions */
    public function __construct(private array $definitions)
    {
    }

    public function all(): array
    {
        $result = [];

        foreach ($this->definitions as $module => $definition) {
            foreach ($definition['services'] ?? [] as $name => $declaration) {
                $service = new ModuleService($module, $name, $declaration);
                $missing = $invalid = [];

                foreach ($service->addressKeys() as $key) {
                    $value = getenv($key);
                    $value = false === $value ? ($_SERVER[$key] ?? $_ENV[$key] ?? '') : $value;

                    if ('' === $value) {
                        $missing[] = $key;
                    } elseif (!$this->valid($value)) {
                        $invalid[] = $key;
                    }
                }
                $result[] = ['service' => $service, 'configured' => [] === $missing && [] === $invalid, 'missing' => $missing, 'invalid' => $invalid];
            }
        }

        return $result;
    }

    private function valid(#[\SensitiveParameter] mixed $address): bool
    {
        if (!\is_string($address) || \strlen($address) > 2048 || str_contains($address, '\\')
            || false === filter_var($address, FILTER_VALIDATE_URL)) {
            return false;
        }
        $parts = parse_url($address);

        return isset($parts['scheme'], $parts['host']) && \in_array(strtolower($parts['scheme']), ['http', 'https'], true)
            && [] === array_intersect(array_keys($parts), ['user', 'pass', 'query', 'fragment']) && 0 !== ($parts['port'] ?? null);
    }
}
