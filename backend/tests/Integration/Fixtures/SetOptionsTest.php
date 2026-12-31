<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use App\Core\Blog\Application\BlogRepository;
use App\Core\Fixtures\DemoSet;
use App\Core\Fixtures\SetDemo;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Filesystem\Filesystem;

final class SetOptionsTest extends KernelTestCase
{
    private string $directory = '';

    protected function tearDown(): void
    {
        new Filesystem()->remove($this->directory);
        parent::tearDown();
    }

    public function testLanguageNamesAndDatesSurviveLoadAndOverwriteWhilePostBlocksStayV4Only(): void
    {
        self::bootKernel();
        $this->directory = sys_get_temp_dir() . '/set-options-' . bin2hex(random_bytes(6));
        mkdir($this->directory . '/mini/content', 0o700, true);
        $contents = [
            ['id' => 'absolute', 'kind' => 'post', 'status' => 'published', 'publishedAt' => '2020-01-02', 'tags' => ['guide']],
            ['id' => 'relative', 'kind' => 'post', 'status' => 'published', 'daysAgo' => 1],
        ];
        $manifest = [
            'name'   => 'mini', 'receipt' => 'project-options-v1', 'contents' => $contents,
            'terms'  => ['tags' => ['guide' => ['de' => 'Anleitung']]],
            'header' => [['id' => 'news', 'type' => 'listing', 'labels' => ['de' => 'Nachrichten']]],
        ];
        file_put_contents($this->directory . '/mini/set.json', json_encode($manifest, JSON_THROW_ON_ERROR));

        foreach (['absolute', 'relative'] as $id) {
            $text = ['title' => ucfirst($id), 'slug' => $id, 'excerpt' => '', 'imageAlt' => ''];
            file_put_contents(
                $this->directory . '/mini/content/' . $id . '.de.md',
                "---\n" . json_encode($text, JSON_THROW_ON_ERROR) . "\n---\nBody",
            );
        }
        $set = DemoSet::read($this->directory, 'mini');
        $loader = self::getContainer()->get(SetDemo::class);
        $blog = self::getContainer()->get(BlogRepository::class);
        self::assertSame(['relative', 'absolute'], array_column($set->posts('news', new \DateTimeImmutable('2026-12-02')), 'id'));

        foreach ([false => 'loaded', true => 'replaced'] as $overwrite => $expected) {
            self::assertSame($expected, $loader->loadSet($set, (bool) $overwrite));
            self::assertSame(
                '2020-01-02T00:00:00+00:00',
                $blog->post($set->uuid('content', 'absolute'))?->publishedAt?->format(DATE_ATOM),
            );
            $translations = $blog->termTranslations($set->uuid('term', 'tags:guide'));
            self::assertSame(['de'], array_column($translations, 'locale'));
            self::assertSame(['Anleitung'], array_column($translations, 'name'));
        }
        file_put_contents(
            $this->directory . '/mini/content/absolute.blocks.json',
            json_encode([['type' => 'text', 'translations' => ['de' => ['body' => 'Structured body']]]], JSON_THROW_ON_ERROR),
        );
        $withBlocks = DemoSet::read($this->directory, 'mini');
        self::assertCount(1, $withBlocks->blocks['absolute']);

        try {
            $loader->loadSet($withBlocks, true);
            self::fail('The outgoing model must refuse structured post blocks.');
        } catch (\InvalidArgumentException $error) {
            self::assertStringContainsString('content model v4', $error->getMessage());
        }
        self::assertSame(
            '2020-01-02T00:00:00+00:00',
            $blog->post($set->uuid('content', 'absolute'))?->publishedAt?->format(DATE_ATOM),
        );
    }
}
