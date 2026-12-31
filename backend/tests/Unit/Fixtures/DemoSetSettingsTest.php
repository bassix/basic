<?php

declare(strict_types=1);

namespace App\Tests\Unit\Fixtures;

use App\Core\Fixtures\DemoSet;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Filesystem\Filesystem;

#[Group('critical')]
final class DemoSetSettingsTest extends TestCase
{
    private string $root = '';

    protected function setUp(): void
    {
        $this->root = __DIR__ . '/../../../var/tmp-codex/set-settings-' . bin2hex(random_bytes(6));
        new Filesystem()->mkdir($this->root . '/mini');
    }

    protected function tearDown(): void
    {
        new Filesystem()->remove($this->root);
    }

    public function testPostHeaderKeepsTheCaptionSeparateFromTheAlternativeText(): void
    {
        new Filesystem()->mkdir($this->root . '/mini/content');
        file_put_contents($this->root . '/mini/set.json', json_encode([
            'name'     => 'mini',
            'receipt'  => 'demo-mini-v1',
            'contents' => [['id' => 'example', 'kind' => 'post', 'status' => 'published', 'daysAgo' => 1]],
        ], \JSON_THROW_ON_ERROR));
        $header = ['title' => 'Example', 'slug' => 'example', 'excerpt' => '', 'imageAlt' => 'Waves', 'teaserCaption' => 'The coast'];
        file_put_contents($this->root . '/mini/content/example.en.md', "---\n" . json_encode($header, \JSON_THROW_ON_ERROR) . "\n---\nBody");
        $text = DemoSet::read($this->root, 'mini')->texts['example']['en'];
        self::assertSame('The coast', $text['teaserCaption'] ?? null);
        self::assertSame('Waves', $text['imageAlt']);
    }

    public function testBuildOutGuideFrontMatterLoadsAsDocumented(): void
    {
        $guide = (string) file_get_contents(__DIR__ . '/../../../../docs/build-out-guide.md');

        if (1 !== preg_match('/```markdown\n(---\n.+?\n---\n.+?)\n```/s', $guide, $sample)) {
            self::fail('The build-out guide must contain a Markdown front-matter sample.');
        }
        new Filesystem()->mkdir($this->root . '/mini/content');
        file_put_contents($this->root . '/mini/content/example.en.md', $sample[1]);
        file_put_contents($this->root . '/mini/set.json', json_encode([
            'name'     => 'mini',
            'receipt'  => 'demo-mini-v1',
            'contents' => [['id' => 'example', 'kind' => 'page', 'status' => 'published', 'daysAgo' => 1]],
        ], \JSON_THROW_ON_ERROR));

        $text = DemoSet::read($this->root, 'mini')->texts['example']['en'];
        self::assertSame('Example', $text['title']);
        self::assertSame('example', $text['slug']);
        self::assertSame('A short introduction.', $text['excerpt']);
        self::assertSame('', $text['imageAlt']);
        self::assertStringContainsString('The body starts here.', $text['body']);
    }

    #[DataProvider('invalidSettings')]
    public function testReaderRefusesInvalidSettings(mixed $settings, string $key): void
    {
        file_put_contents($this->root . '/mini/set.json', json_encode([
            'name'     => 'mini',
            'receipt'  => 'demo-mini-v1',
            'settings' => $settings,
        ], \JSON_THROW_ON_ERROR));

        try {
            DemoSet::read($this->root, 'mini');
            self::fail('The set reader accepted invalid settings.');
        } catch (\InvalidArgumentException $error) {
            self::assertStringContainsString('Set "mini"', $error->getMessage());
            self::assertStringContainsString('key "' . $key . '"', $error->getMessage());
            self::assertStringContainsString('Allowed keys:', $error->getMessage());
            self::assertStringNotContainsString('private-canary-value', $error->getMessage());
        }
    }

    /** @return iterable<string, array{mixed, string}> */
    public static function invalidSettings(): iterable
    {
        foreach ([null, [], true, 'content', 1, [true]] as $index => $settings) {
            yield 'object required ' . $index => [$settings, 'settings'];
        }

        foreach ([null, 'false', 0, 1, [], new \stdClass()] as $index => $value) {
            yield 'strict boolean ' . $index => [['contactConfirmation' => $value], 'contactConfirmation'];
        }

        foreach (['', '../private', 'https://foreign.invalid/image.webp', false, 1, [], new \stdClass(), str_repeat('x', 101)] as $index => $value) {
            yield 'invalid share key ' . $index => [['defaultShareImage' => $value], 'defaultShareImage'];
        }

        foreach (['grid', 'SYSTEM', '', false, 1, [], new \stdClass()] as $index => $value) {
            yield 'invalid font ' . $index => [['fontPreset' => $value], 'fontPreset'];
        }

        foreach (['siteName', 'defaultLocale', 'locales', 'themePrimary', 'legalRetentionDays', 'blogView',
            'antispamChallenge', 'budgetMailsPerHour', 'mailAccount', 'modules', 'unknown', 'ContactConfirmation'] as $key) {
            yield 'forbidden ' . $key => [[
                'contactConfirmation' => true,
                $key                  => 'private-canary-value',
            ], $key];
        }
    }
}
