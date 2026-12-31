<?php

declare(strict_types=1);

namespace App\Core\Site\Infrastructure\Persistence;

use App\Core\Site\Application\LegalContent;
use App\Core\Site\Domain\Settings;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Reads `<content>/project/legal/<locale>/<slug>.md`, then `<content>/legal/<locale>/<slug>.md`. The path is built
 * only from an allowlisted locale and a slug that matches `SLUG`, so `..`, separators, encoded or NUL characters never
 * reach the filesystem. Files over 256 KiB are treated as missing. Template contract tests can explicitly
 * select the shipped source alone; normal callers keep project overrides, including project labels.
 */
final readonly class FilesystemLegalContent implements LegalContent
{
    public const string SLUG = '/^[a-z0-9]+(-[a-z0-9]+)*$/D';

    private const int MAX_BYTES = 262144;

    public function __construct(
        #[Autowire('%app.content_dir%')]
        private string $contentDir,
        private bool $projectOverrides = true,
    ) {
    }

    public function find(string $locale, string $slug): ?array
    {
        if (!\in_array($locale, Settings::LOCALES, true) || \strlen($slug) > 64 || 1 !== preg_match(self::SLUG, $slug)) {
            return null;
        }

        foreach ($this->projectOverrides ? ['project/legal', 'legal'] : ['legal'] as $root) {
            $file = $this->contentDir . '/' . $root . '/' . $locale . '/' . $slug . '.md';
            $size = is_file($file) ? filesize($file) : false;
            $markdown = false !== $size && $size <= self::MAX_BYTES ? file_get_contents($file) : false;
            $time = false === $markdown ? false : filemtime($file);

            if (false !== $markdown && false !== $time) {
                return [
                    'markdown'  => $markdown,
                    'updatedAt' => new \DateTimeImmutable('@' . $time),
                    'template'  => 'legal' === $root,
                ];
            }
        }

        return null;
    }

    public function labels(string $locale): array
    {
        $labels = ['empty' => '', 'legalForm' => []];

        if (!\in_array($locale, Settings::LOCALES, true)) {
            return $labels;
        }

        foreach ($this->projectOverrides ? ['legal', 'project/legal'] : ['legal'] as $root) {
            $file = $this->contentDir . '/' . $root . '/' . $locale . '/labels.json';
            $size = is_file($file) ? filesize($file) : false;
            $data = false !== $size && $size <= self::MAX_BYTES ? json_decode((string) file_get_contents($file), true) : null;

            if (\is_array($data)) {
                $labels['empty'] = \is_string($data['empty'] ?? null) ? $data['empty'] : $labels['empty'];
                $forms = array_filter(\is_array($data['legalForm'] ?? null) ? $data['legalForm'] : [], \is_string(...));
                $labels['legalForm'] = [...$labels['legalForm'], ...$forms];
            }
        }

        return $labels;
    }
}
