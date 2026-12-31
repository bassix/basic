<?php

declare(strict_types=1);

namespace App\Tests\Unit\Fixtures;

use App\Core\Blog\Domain\BlogContent;
use App\Core\Fixtures\DemoSet;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/**
 * No release writes an alt text (#2598), and the loader of a content set makes none up: a picture without one is loaded
 * and stays unreleased. So every picture of every set the starter ships must bring its alt text, in each language of
 * the content it belongs to; a gallery picture in each language the set has.
 */
#[Group('critical')]
final class DemoSetAltTextsTest extends TestCase
{
    private const array ROOTS = [__DIR__ . '/../../../../fixtures/demo', __DIR__ . '/../../../../fixtures/project'];

    public function testEveryPictureOfEverySetOfTheStarterHasAnAltTextInEachOfItsLanguages(): void
    {
        $missing = [];
        $checked = 0;

        foreach (self::ROOTS as $root) {
            $files = glob($root . '/*/set.json');
            self::assertNotFalse($files);

            foreach ($files as $file) {
                $set = DemoSet::read($root, basename(\dirname($file)));
                $offered = array_values(array_filter(BlogContent::LOCALES, static fn (string $locale): bool => [] !== array_filter($set->texts, static fn (array $texts): bool => isset($texts[$locale]))));

                foreach ($set->mediaItems() as $item) {
                    // An archive is a document: its title names it, and it has no alt text.
                    if ('' === $item['file']) {
                        continue;
                    }

                    foreach (isset($set->gallery[$item['id']]) ? $offered : $set->locales($item['id']) as $locale) {
                        ++$checked;

                        if ('' === trim($item['alt'][$locale] ?? '')) {
                            $missing[] = $set->name . ': ' . $item['id'] . ' (' . $locale . ')';
                        }
                    }
                }
            }
        }
        self::assertSame([], $missing, 'A picture without an alt text is loaded but never released; give it one in its sidecar (metadata.alt) or in its content (imageAlt).');
        self::assertGreaterThan(0, $checked, 'The sets of the starter were not found.');
    }
}
