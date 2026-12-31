<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Content\Application\Blocks\BlockMarkdown;
use App\Core\Media\Domain\DocumentProfile;
use App\Core\Media\Domain\MediaAddress;
use App\Core\Media\Domain\MediaAsset;
use Doctrine\ORM\EntityManagerInterface;

/**
 * `{{document:<name>}}` in a text of a content set. As the target of an HTML or Markdown link, in any way Markdown writes one, with
 * or without a place behind it, it is stored as `media:<id>`, so the page shows the name the document has when it is
 * read (#2598). In code it stays as
 * written; anywhere else it is the address the document has now.
 */
final readonly class DemoDocumentLinks
{
    public function __construct(private BlockMarkdown $markdown, private EntityManagerInterface $entities)
    {
    }

    /**
     * @param array<string, string> $images  library ids by the name the set gives them
     * @param string                $standIn the id that stands for every medium while the set is checked before the import
     */
    public function stored(string $body, array $images, string $standIn): string
    {
        // Each occurrence gets a word of its own, and the parser of the content says which of them are link targets.
        $marker = 'bxdoc' . bin2hex(random_bytes(8)) . 'x';
        $found = [];
        $marked = (string) preg_replace_callback('/\{\{document:([a-z0-9-]+)\}\}/', static function (array $match) use ($marker, &$found): string {
            $found[] = [$match[0], $match[1]];

            return $marker . (\count($found) - 1) . 'x';
        }, $body);

        if ([] === $found) {
            return $body;
        }
        $read = $this->markdown->linksAndCode($marked);
        $replacements = [];

        foreach ($found as $number => [$written, $name]) {
            $word = $marker . $number . 'x';
            $id = $images[$name] ?? throw new \RuntimeException('A text refers to an unknown demo document.');
            // Validation before import uses the same inert stand-in as image placeholders.
            $asset = $standIn === $id ? null : $this->entities->find(MediaAsset::class, $id);
            $released = $asset instanceof MediaAsset && 'document' === $asset->kind && 'ready' === $asset->status && null !== $asset->releasedProfile && DocumentProfile::valid($asset->releasedProfile, $asset->releasedVariants[0]['checksum'] ?? $asset->hash);

            if ($standIn !== $id && !$released) {
                throw new \RuntimeException('A demo document has not been released.');
            }

            if (str_contains($read['code'], $word)) {
                $replacements[$word] = $written;
            } elseif (array_any($read['targets'], static fn (string $target): bool => $target === $word || str_starts_with($target, $word . '#'))) {
                // A place behind it (`#page=2`) stays written behind the id.
                $replacements[$word] = 'media:' . $id;
            } else {
                // Before release the public name can still change. Reserve the longest archive path.
                $address = $released
                    ? DocumentProfile::path($asset->id, $asset->releasedProfile, $asset->mime ?? '', $asset->publicName)
                    : DocumentProfile::path($id, DocumentProfile::token(str_repeat('0', 64)), 'application/gzip', str_repeat('a', MediaAddress::NAME_MAX));
                $replacements[$word] = $address ?? throw new \RuntimeException('A demo document has not been released.');
            }
        }

        return strtr($marked, $replacements);
    }
}
