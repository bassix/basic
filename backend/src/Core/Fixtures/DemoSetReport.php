<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

/** Messages describe the current load only, including skipped records and cleared optional keys. */
final class DemoSetReport
{
    /** @var array<string, list<string>> */
    private array $messages = [];

    /** @var array<string, list<string>> */
    private array $languagesBySet = [];

    public function __construct(private readonly SetLanguages $languages = new SetLanguages())
    {
    }

    public function reset(string $name): void
    {
        $this->messages[$name] = [];
        $this->languagesBySet[$name] = [];
    }

    /** @param list<string> $stored
     * @param list<string> $written */
    public function replaced(DemoSet $set, string $key, array $stored, array $written): void
    {
        if ([] === $stored) {
            return;
        }
        $kept = array_keys($this->languages->protectedValues(array_fill_keys(array_diff($stored, $written), true)));
        // Omitted enabled translations are removed by replacement, never reported as kept.
        $written = array_unique([...$written, ...array_diff($stored, $kept)]);
        sort($kept);
        sort($written);
        $this->languagesBySet[$set->name][] = sprintf(
            'Content %s replaced languages %s and kept %s.',
            $key,
            implode(', ', $written),
            [] === $kept ? 'none' : implode(', ', $kept),
        );
    }

    /** @return list<string> */
    public function replacements(string $name): array
    {
        return $this->languagesBySet[$name] ?? [];
    }

    public function add(string $name, string $message): void
    {
        $this->messages[$name][] = $message;
    }

    /** @return list<string> */
    public function notices(string $name): array
    {
        return $this->messages[$name] ?? [];
    }
}
