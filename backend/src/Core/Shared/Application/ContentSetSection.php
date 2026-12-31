<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;

/**
 * ContentSetSections::standalone() constructs each section with only the entity manager.
 *
 * @phpstan-type Entry array{id: string, key: string, at: \DateTimeImmutable, data: array<string, string>, links: array<string, string>}
 */
#[AutoconfigureTag]
interface ContentSetSection
{
    /** @var array<string, string> Required seed receipt IDs and their operator-facing descriptions. */
    public const array QA_SEEDS = [];

    /** @var array<string, list<string>> */
    public const array QA_WORDS = [];

    /** @return list<string> */
    public static function summary(): array;

    /** @param list<string> $locales */
    public static function read(string $directory, string $name, string $receipt, array $locales): SetData;

    /**
     * @param list<string>                                                                          $locales
     * @param \Closure(string, string, array<string, string>=, array<string, string>=, int=): Entry $entry
     * @param \Closure(string, int): string                                                         $address
     * @param \Closure(string, string, string, string, string, int, array<string, string>): void    $mail
     *
     * @return array<string, list<Entry>>
     */
    public static function inventory(SetContext $ctx, array $locales, \Closure $entry, \Closure $address, \Closure $mail): array;

    /**
     * @param array<string, list<Entry>>                                  $rows
     * @param \Closure(string, int): array<string, string>                $labels
     * @param \Closure(string, int): array<string, array<string, string>> $metadata
     *
     * @return array<string, SetData> parts keyed by durable checkpoint identity
     */
    public static function prepare(SetContext $ctx, array $rows, \Closure $labels, \Closure $metadata, bool $writing): array;

    public static function accepts(SetData $data, string $phase): bool;

    public function key(): string;

    public function order(): int;

    public function validate(SetData $section, SetContext $ctx): void;

    public function load(SetData $section, SetContext $ctx): void;

    public function prune(SetData $section, SetContext $ctx): void;
}
