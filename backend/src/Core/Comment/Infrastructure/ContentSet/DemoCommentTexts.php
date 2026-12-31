<?php

declare(strict_types=1);

namespace App\Core\Comment\Infrastructure\ContentSet;

use Symfony\Component\DependencyInjection\Attribute\Autowire;

/** Topic-specific conversations are fixture data, with independently written language versions. */
final class DemoCommentTexts
{
    /** @var array<string, array<string, list<string>>> */
    private array $languages = [];

    public function __construct(#[Autowire('%kernel.project_dir%/../fixtures/demo/comments')] private readonly string $directory = __DIR__ . '/../../../../../../fixtures/demo/comments')
    {
    }

    /** @return list<string> */
    public function conversation(string $locale, string $topic): array
    {
        if (!isset($this->languages[$locale])) {
            $path = $this->directory . '/' . $locale . '.json';
            $raw = is_file($path) ? file_get_contents($path) : false;

            if (false === $raw) {
                throw new \RuntimeException('Missing demo comment language: ' . $locale);
            }
            $this->languages[$locale] = $this->decode($raw);
        }

        return $this->languages[$locale][$topic] ?? $this->languages[$locale]['references'];
    }

    /** @return array<string, list<string>> */
    private function decode(string $raw): array
    {
        $data = json_decode($raw, true, 16, \JSON_THROW_ON_ERROR);

        if (!\is_array($data)) {
            throw new \RuntimeException('Demo comment conversations must be an object.');
        }
        $result = [];

        foreach ($data as $topic => $messages) {
            if (!\is_string($topic) || !\is_array($messages) || !array_is_list($messages) || \count($messages) < 3) {
                throw new \RuntimeException('A demo conversation needs a topic and at least three messages.');
            }
            $texts = [];

            foreach ($messages as $message) {
                if (!\is_string($message) || '' === trim($message)) {
                    throw new \RuntimeException('A demo comment must contain text.');
                }
                $texts[] = $message;
            }
            $result[$topic] = $texts;
        }

        return $result;
    }
}
