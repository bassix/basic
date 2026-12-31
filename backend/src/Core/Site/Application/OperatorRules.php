<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Site\Domain\OperatorPolicy;
use Symfony\Component\Yaml\Yaml;

/**
 * The validation matrix `config/operator-rules.yaml` (92 "Data contract Site", R-32-21): which fields every operator
 * fills, which legal form, country and offering add, and which conditional details the public view may show. One
 * source for the admin check on `PUT`, the public release ({@see ReleasedConditionalFields}) and the admin form
 * (`GET /api/admin/operator/rules`). A rule applies when every key of its `when` holds one of the listed values.
 *
 * @phpstan-type Rule array{when: array<string, list<string>>, require?: list<string>, release?: list<string>}
 * @phpstan-type Matrix array{legalForms: list<string>, offerings: list<string>, required: list<string>, released: list<string>, conditional: list<string>, rules: list<Rule>}
 */
final readonly class OperatorRules implements OperatorPolicy
{
    private const array FACTS = ['legalForm', 'countryCode', 'offering'];

    /** @param Matrix $matrix */
    private function __construct(public array $matrix)
    {
    }

    /** @throws \InvalidArgumentException when the file names an unknown field or fact, so a typo never silently drops a duty */
    public static function fromFile(string $path): self
    {
        /** @var Matrix $matrix */
        $matrix = Yaml::parseFile($path);
        $named = [...$matrix['required'], ...$matrix['released'], ...$matrix['conditional']];

        foreach ($matrix['rules'] as $rule) {
            $named = [...$named, ...$rule['require'] ?? [], ...$rule['release'] ?? []];

            if ([] !== array_diff(array_keys($rule['when']), self::FACTS)) {
                throw new \InvalidArgumentException('operator-rules.yaml: a rule may only depend on legalForm, countryCode and offering.');
            }
        }

        if ([] !== array_diff($named, OperatorRecord::FIELDS)) {
            throw new \InvalidArgumentException('operator-rules.yaml names a field that the operator does not have.');
        }

        return new self($matrix);
    }

    /** Only the initial production record awaits routing. Admin writes still require the complete matrix. */
    public function forInitialMailSetup(): self
    {
        $matrix = $this->matrix;
        $matrix['required'] = array_values(array_diff($matrix['required'], ['contactRecipients', 'systemRecipients']));

        return new self($matrix);
    }

    public function legalForms(): array
    {
        return $this->matrix['legalForms'];
    }

    public function offerings(): array
    {
        return $this->matrix['offerings'];
    }

    /** @return list<string> the fields that must hold a value for these facts */
    public function required(string $legalForm, string $countryCode, string $offering): array
    {
        return $this->collect($this->matrix['required'], 'require', $legalForm, $countryCode, $offering);
    }

    /** @return list<string> the conditional details the public view may show for these facts */
    public function released(string $legalForm, string $countryCode, string $offering): array
    {
        return $this->collect($this->matrix['released'], 'release', $legalForm, $countryCode, $offering);
    }

    /** Whether the field belongs to a record with these facts: not conditional, or required or released by a rule. */
    public function applies(string $field, string $legalForm, string $countryCode, string $offering): bool
    {
        return !\in_array($field, $this->matrix['conditional'], true)
            || \in_array($field, [...$this->collect([], 'require', $legalForm, $countryCode, $offering), ...$this->collect([], 'release', $legalForm, $countryCode, $offering)], true);
    }

    /**
     * @param list<string>        $base
     * @param 'require'|'release' $key
     *
     * @return list<string>
     */
    private function collect(array $base, string $key, string $legalForm, string $countryCode, string $offering): array
    {
        $facts = ['legalForm' => $legalForm, 'countryCode' => $countryCode, 'offering' => $offering];

        foreach ($this->matrix['rules'] as $rule) {
            $holds = array_all($rule['when'], static fn (array $values, string $fact): bool => \in_array($facts[$fact], $values, true));
            $base = $holds ? [...$base, ...$rule[$key] ?? []] : $base;
        }

        return array_values(array_unique($base));
    }
}
