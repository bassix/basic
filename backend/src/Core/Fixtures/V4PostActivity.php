<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\SetContext;
use App\Core\Shared\Module\ModuleRegistry;

/** Both v4 writers publish pages before running their historical activity. */
final readonly class V4PostActivity
{
    public function __construct(private ContentSetSections $sections, private Clock $clock)
    {
    }

    /**
     * @param array<string, string> $pages
     * @param array<string, string> $topics
     */
    public function load(string $name, array $pages, array $topics = []): void
    {
        $key = ModuleRegistry::COMMENTS;

        if (!$this->sections->has($key)) {
            return;
        }
        $now = $this->clock->now();
        $ctx = new SetContext($name, SetContext::ACTIVITY, $now, static fn (string $kind, string $key): string => $pages[$key], pages: $pages);
        $posts = [];

        foreach ($pages as $page => $id) {
            $posts[] = ['id' => $id, 'key' => $page, 'at' => $now, 'data' => ['topic' => $topics[$page] ?? $name . '/' . $page], 'links' => []];
        }
        $class = ContentSetSections::declarations()[$key];
        $parts = $class::prepare($ctx, ['post' => $posts], static fn (): array => [], static fn (): array => [], true);
        $this->sections->run('load', $parts, $ctx);
    }
}
