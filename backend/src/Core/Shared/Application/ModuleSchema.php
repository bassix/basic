<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use Psr\Container\ContainerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\DependencyInjection\Attribute\AutowireLocator;

final readonly class ModuleSchema
{
    /** @param array<string,array<string,list<mixed>>> $fields */
    public function __construct(
        #[Autowire('%app.module_settings%')]
        public array $fields,
        #[AutowireLocator('app.live_module_settings', indexAttribute: 'module')]
        private ?ContainerInterface $live = null,
    ) {
    }

    public function hasLiveSettings(string $module): bool
    {
        return $this->live?->has($module) ?? false;
    }

    public function liveSettings(string $module): LiveModuleSettings
    {
        $reader = $this->live?->get($module);

        return $reader instanceof LiveModuleSettings ? $reader : throw new \LogicException('Missing live settings reader.');
    }

    /** @param array<mixed> $fields */
    public static function validate(string $module, array $fields): void
    {
        if ([] === $fields) {
            throw new \InvalidArgumentException("Missing $module settings keys.");
        }

        foreach ($fields as $key => $rule) {
            if (!is_string($key) || 1 !== preg_match('/^[a-z][a-zA-Z0-9]{0,63}$/D', $key)
                || !is_array($rule) || !array_is_list($rule) || !isset($rule[1]) || !self::accepts($rule, self::sample($rule))) {
                throw new \InvalidArgumentException("Invalid setting $module.$key.");
            }
        }
    }

    /** @param array<array-key,mixed> $values */
    public function check(string $module, array $values): void
    {
        $fields = $this->fields[$module];

        if ([] !== array_diff_key($values, $fields)) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $violations = [];

        foreach ($fields as $key => $rule) {
            if (!self::accepts($rule, $values[$key] ?? null)) {
                $violations[] = ['field' => $key, 'code' => array_key_exists($key, $values) ? 'invalid' : 'required'];
            }
        }

        if ([] !== $violations) {
            throw new Rejected(Rejection::Validation, violations: $violations);
        }
    }

    /** @param list<mixed> $rule */
    private static function sample(array $rule): mixed
    {
        $default = $rule[1];

        if (!is_string($default) || 1 !== preg_match('/^%[a-zA-Z_][a-zA-Z0-9_.-]*%$/D', $default)) {
            return $default;
        }

        // Container parameters resolve later. Check the declaration with an allowed value.
        return match ($rule[0]) {
            'bool'  => false,
            'int'   => $rule[2] ?? null,
            'enum'  => is_array($rule[2] ?? null) ? ($rule[2][0] ?? null) : null,
            default => null,
        };
    }

    /** @param list<mixed> $rule */
    private static function accepts(array $rule, mixed $value): bool
    {
        return match ($rule[0] ?? null) {
            'bool' => 2 === count($rule) && is_bool($value),
            'int'  => 4 === count($rule) && is_int($value) && is_int($rule[2]) && is_int($rule[3])
                && $value >= $rule[2] && $value <= $rule[3],
            'enum' => 3 === count($rule) && is_string($value) && is_array($rule[2]) && array_is_list($rule[2])
                && array_all($rule[2], static fn (mixed $item): bool => is_string($item)) && in_array($value, $rule[2], true),
            default => false,
        };
    }
}
