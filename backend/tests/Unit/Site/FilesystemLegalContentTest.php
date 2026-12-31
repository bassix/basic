<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Site\Infrastructure\Persistence\FilesystemLegalContent;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class FilesystemLegalContentTest extends TestCase
{
    private const string ROOT = __DIR__ . '/../../Fixtures/content';

    public function testProjectTemplateWinsOverTheStarterTemplate(): void
    {
        $content = new FilesystemLegalContent(self::ROOT);

        self::assertStringContainsString('project override', $content->find('en', 'privacy')['markdown'] ?? '');
        self::assertFalse($content->find('en', 'privacy')['template'] ?? true);
        self::assertTrue($content->find('en', 'legal-notice')['template'] ?? false);
        self::assertStringContainsString('Legal notice', $content->find('en', 'legal-notice')['markdown'] ?? '');
        $page = $content->find('en', 'only-en');
        self::assertNotNull($page);
        self::assertSame(filemtime(self::ROOT . '/legal/en/only-en.md'), $page['updatedAt']->getTimestamp());
        self::assertNull($content->find('de', 'only-en'));
        self::assertNull($content->find('en', 'missing'));
    }

    public function testTemplateContractsCanSelectTheShippedSourceDespiteAProjectOverride(): void
    {
        $content = new FilesystemLegalContent(self::ROOT, projectOverrides: false);
        $page = $content->find('en', 'privacy');

        self::assertNotNull($page);
        self::assertTrue($page['template']);
        self::assertStringNotContainsString('project override', $page['markdown']);
        self::assertSame(file_get_contents(self::ROOT . '/legal/en/privacy.md'), $page['markdown']);
    }

    /** @return iterable<string, array{string, string}> */
    public static function hostileInput(): iterable
    {
        yield 'parent directory reaches an existing file outside the content root' => ['en', '../../../outside'];

        yield 'deeper parent directory' => ['en', '../../../../Fixtures/outside'];

        yield 'locale as traversal' => ['../project/legal/en', 'privacy'];

        yield 'locale with slash' => ['en/../en', 'privacy'];

        yield 'absolute path' => ['en', '/etc/passwd'];

        yield 'dot segment' => ['en', '.'];

        yield 'hidden file' => ['en', '.privacy'];

        yield 'extension' => ['en', 'privacy.md'];

        yield 'NUL byte' => ['en', "privacy\0.txt"];

        yield 'NUL byte before the path' => ['en', "../../../outside\0"];

        yield 'encoded slash' => ['en', '..%2f..%2foutside'];

        yield 'backslash' => ['en', '..\\..\\outside'];

        yield 'uppercase' => ['en', 'Privacy'];

        yield 'underscore' => ['en', 'legal_notice'];

        yield 'leading hyphen' => ['en', '-privacy'];

        yield 'double hyphen' => ['en', 'legal--notice'];

        yield 'trailing newline' => ['en', "privacy\n"];

        yield 'too long' => ['en', str_repeat('a', 65)];

        yield 'empty' => ['en', ''];

        yield 'unknown locale' => ['xx', 'privacy'];

        yield 'uppercase locale' => ['EN', 'privacy'];
    }

    #[DataProvider('hostileInput')]
    public function testSlugAndLocaleThatCouldLeaveTheContentRootFindNothing(string $locale, string $slug): void
    {
        self::assertFileExists(self::ROOT . '/../outside.md');
        self::assertNull(new FilesystemLegalContent(self::ROOT)->find($locale, $slug));
    }
}
