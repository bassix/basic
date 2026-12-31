<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use App\Core\Content\Application\Blocks\BlockMarkdown;
use App\Core\Fixtures\DemoDocumentLinks;
use App\Core\Media\Domain\DocumentProfile;
use App\Core\Media\Domain\MediaAsset;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Uid\Uuid;

/**
 * A text of a content set links a document in any notation of Markdown; what is stored follows a rename and a
 * withdrawal (#2598).
 */
final class DemoDocumentLinksTest extends KernelTestCase
{
    private const string STAND_IN = '00000000-0000-4000-8000-000000000000';

    private const string LINK = '{{document:archive}}';

    /** @return iterable<string, array{string}> */
    public static function notations(): iterable
    {
        yield 'inline' => ['[Archive](' . self::LINK . ')'];

        yield 'spaces inside the parentheses' => ['[Archive]( ' . self::LINK . ' )'];

        yield 'angle brackets' => ['[Archive](<' . self::LINK . '>)'];

        yield 'a title behind it' => ['[Archive](' . self::LINK . ' "Download")'];

        yield 'on the next line' => ["[Archive](\n" . self::LINK . "\n)"];

        yield 'full reference' => ["[Archive][files]\n\n[files]: " . self::LINK];

        yield 'collapsed reference' => ["[Archive][]\n\n[Archive]: <" . self::LINK . "> 'Download'"];

        yield 'shortcut reference' => ["[Archive]\n\n[archive]:\n  " . self::LINK];

        yield 'in a list in a quote' => ['> - **[Archive]( ' . self::LINK . ' )**'];
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('notations')]
    public function testEveryNotationOfALinkIsStoredByIdAndFollowsTheDocument(string $written): void
    {
        $asset = $this->released();
        $stored = $this->links()->stored($written, ['archive' => $asset->id], self::STAND_IN);
        self::assertSame(str_replace(self::LINK, 'media:' . $asset->id, $written), $stored);
        $markdown = self::getContainer()->get(BlockMarkdown::class);
        self::assertStringContainsString('href="' . $this->address($asset) . '"', $markdown->toSafeHtml($stored, 'en'));

        $asset->name('new-name');
        $this->entities()->flush();
        $renamed = $markdown->toSafeHtml($stored, 'en');
        self::assertStringContainsString('/new-name.pdf"', $renamed);
        self::assertStringNotContainsString('/old-name.pdf', $renamed);

        $asset->decideRelease(null, ['by' => 'test']);
        $this->entities()->flush();
        $withdrawn = $markdown->toSafeHtml($stored, 'en');
        self::assertStringContainsString('Archive', $withdrawn);
        self::assertStringNotContainsString('<a ', $withdrawn);
    }

    public function testAPlaceholderInCodeStaysAsWrittenAndOneInTheTextIsTheAddress(): void
    {
        $asset = $this->released();
        $images = ['archive' => $asset->id];
        $link = '[Archive](' . self::LINK . ')';
        $code = 'Write `' . $link . "`:\n\n```\n" . $link . "\n```\n\n    " . self::LINK . "\n";
        self::assertSame($code, $this->links()->stored($code, $images, self::STAND_IN));

        $mixed = '`' . self::LINK . '` [a](' . self::LINK . ') at ' . self::LINK . ' [' . self::LINK . '](/en/contact)';
        $address = $this->address($asset);
        self::assertSame('`' . self::LINK . '` [a](media:' . $asset->id . ') at ' . $address . ' [' . $address . '](/en/contact)', $this->links()->stored($mixed, $images, self::STAND_IN));
    }

    private function released(): MediaAsset
    {
        $asset = new MediaAsset(Uuid::v7()->toRfc4122(), hash('sha256', 'archive'), 'document');
        $asset->title = ['en' => 'Archive'];
        $asset->mime = 'application/pdf';
        $asset->markReady();
        $this->entities()->persist($asset);
        $this->entities()->flush();
        $asset->name('old-name');
        $asset->decideRelease([['name' => 'file', 'mime' => 'application/pdf', 'width' => 0, 'height' => 0, 'bytes' => 9, 'checksum' => $asset->hash]], ['by' => 'test']);
        $this->entities()->flush();

        return $asset;
    }

    private function address(MediaAsset $asset): string
    {
        return DocumentProfile::path($asset->id, (string) $asset->releasedProfile, 'application/pdf', $asset->publicName) ?? throw new \LogicException('The test document has no address.');
    }

    private function links(): DemoDocumentLinks
    {
        return new DemoDocumentLinks(self::getContainer()->get(BlockMarkdown::class), $this->entities());
    }

    private function entities(): EntityManagerInterface
    {
        return self::getContainer()->get(EntityManagerInterface::class);
    }
}
