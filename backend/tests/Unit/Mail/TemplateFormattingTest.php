<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Twig\Environment;
use Twig\Loader\ArrayLoader;

#[Group('critical')]
final class TemplateFormattingTest extends TestCase
{
    /** @return iterable<string, array{string}> */
    public static function signatures(): iterable
    {
        yield 'multiline' => ["First line\n\nSecond line"];

        yield 'intentional spaces' => ["  First line\nSecond line  "];

        yield 'escaped input' => ["<unsafe>\nSecond line"];
    }

    #[DataProvider('signatures')]
    public function testStrictFormatterTrimMarkersPreservePreLineContentAndEscaping(string $signature): void
    {
        // The formatter preserves the original inline boundary with native Twig whitespace controls.
        $twig = new Environment(new ArrayLoader([
            'original'  => '<p style="white-space:pre-line">{{ signature }}</p>',
            'formatted' => "<p style='white-space:pre-line'>\n  {{- signature -}}\n</p>\n",
        ]), ['autoescape' => 'html']);
        $original = $twig->render('original', ['signature' => $signature]);
        $formatted = $twig->render('formatted', ['signature' => $signature]);

        self::assertSame($this->paragraph($original), $this->paragraph($formatted));
        self::assertStringNotContainsString('<unsafe>', $formatted);
    }

    private function paragraph(string $html): string
    {
        $document = new \DOMDocument();
        $document->loadHTML($html);
        $paragraph = $document->getElementsByTagName('p')->item(0);
        self::assertInstanceOf(\DOMElement::class, $paragraph);

        return $paragraph->textContent;
    }
}
