<?php

declare(strict_types=1);

namespace App\Tests\Integration\Site;

use App\Core\Shared\Application\LegalMarkdown;
use App\Core\Shared\Application\MarkdownRenderer;
use App\Core\Shared\Infrastructure\Markdown\CommonMarkComments;
use App\Tests\Unit\Shared\ContentContactsTest;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Finder\Finder;

/** #3091: a comment that lost its end hides nothing, and a text without such a comment is rendered as before. */
#[Group('critical')]
final class LegalMarkdownTest extends KernelTestCase
{
    /** @return iterable<string, array{string, string}> the text, and the one whose page it has to show */
    public static function damaged(): iterable
    {
        yield 'a note' => ["Above.\n\n<!-- a note\n\nBelow.", "Above.\n\n&lt; !--  a note\n\nBelow."];

        yield 'a complete remark beside it can be read too' => ["<!-- hidden -->\n\n<!-- a note\n\nBelow.", "&lt; !--  hidden  -->\n\n&lt; !--  a note\n\nBelow."];

        yield 'complete markers alone on their line are taken out' => ["<!-- section:news -->\r\nOne.\r\n<!-- /section:news -->\r\n\r\n<!-- /cookie-notice\r\n\r\nBelow.", "\n\nOne.\n\n&lt; !--  /cookie-notice\n\nBelow."];

        yield 'other forms of a marker are not' => ["<!-- section:news --> One.\n\n <!-- cookie-notice -->\n\n<!--cookie-notice-->\n\n<!--\n\nBelow.", "&lt; !--  section:news  --> One.\n\n&lt; !--  cookie-notice  -->\n\n&lt; !-- cookie-notice -->\n\n&lt; !-- \n\nBelow."];

        yield 'words like a marker' => ["<!-- Section:news, as you like.\n\nCookie-Notice: your choices.\n\nBelow.", "&lt; !--  Section:news, as you like.\n\nCookie-Notice: your choices.\n\nBelow."];

        yield 'the same comment in code and beside it' => ['Example `<!-- one <!-- two -->` and <!-- one <!-- two --> end. Below.', 'Example `< !--  one < !--  two  -->` and &lt; !--  one &lt; !--  two  --> end. Below.'];

        yield 'an end outside the quote behind ten others' => [str_repeat("<!-- note\n\n", 10) . "> <!-- a\n\nits end -->\n\n<!-- hidden -->\n\nBelow.", str_repeat("&lt; !--  note\n\n", 10) . "> &lt; !--  a\n\nits end  -->\n\n&lt; !--  hidden  -->\n\nBelow."];

        yield 'code over the line of the opening' => ["Before `example\n<!-- note\nend`\n\nBelow.", "Before `example\n< !--  note\nend`\n\nBelow."];

        yield 'in another block of HTML' => ["<div>\n<!-- a\n</div>\n\nBelow.", "<div>\n&lt; !--  a\n</div>\n\nBelow."];

        yield 'behind a complete comment on its line' => ["<!-- a --> text <!-- b\n\nBelow.", "&lt; !--  a  --> text &lt; !--  b\n\nBelow."];

        yield 'nothing grows together behind the sanitizer' => ["<scr\n<!--ipt>alert(2)</script>\n\n[one](java<!--script:alert(1))\n\nBelow.", "<scr\n&lt; !-- ipt>alert(2)</script>\n\n[one](java&lt; !-- script:alert(1))\n\nBelow."];
    }

    #[DataProvider('damaged')]
    public function testATextWithADamagedCommentHidesNothing(string $markdown, string $shown): void
    {
        $html = $this->html($markdown);

        self::assertSame($this->renderer()->toSafeHtml($shown), $html);
        self::assertStringContainsString('Below.', $html);
        self::assertStringNotContainsString('<script', $html);
    }

    /** The masking of a number, an address and a link looks at what stands beside them, and a remark can hold one too. */
    public function testContactsBesideTheSignsAreMasked(): void
    {
        $contacts = [...ContentContactsTest::contacts(), ['<canary@example.invalid>', 'email'], ['[write](mailto:canary@example.invalid)', 'email'], ['[call](tel:+492117654321)', 'phone'], ['+12025550123', 'phone']];

        foreach ($contacts as [$text, $kind]) {
            foreach (['<!--%s', '<!--     %s', '<!--%s-->', 'Call <!--%s--> now.', "%s<!--\n"] as $form) {
                $html = $this->html(\sprintf($form, $text) . "\n\n<!--\n\nBelow.");
                self::assertStringContainsString('Below.', $html);

                if (null !== $kind) {
                    self::assertStringNotContainsString(trim($text, '<>'), $html, \sprintf($form, $text));
                }
            }
        }
    }

    /** @return iterable<string, array{string}> */
    public static function undamaged(): iterable
    {
        yield 'a block of code' => ["```html\n<!--\n<!-- cookie-notice\n```\n\nBelow."];

        yield 'indented code' => ["Above.\n\n    <!-- indented\n\nBelow."];

        yield 'a span of code' => ['Inline `<!--` and ``<!-- section:newsletter`` stay.'];

        yield 'escaped' => ['The signs \<!-- open a comment.'];

        yield 'in a sentence, where the signs without an end hide nothing' => ["Data<!-- protection applies.\n\n| a |\n|---|\n| <!-- 1 |\n\nAnd <!-- a complete\nremark --> one."];

        yield 'in a tag' => ["<p title=\"<!-- a\">One</p>\n\n<!X <!-- a >\n\nTwo <b title=\"<!--\">three</b>.\n\nBelow."];

        yield 'complete comments' => ["<!-- cookie-notice -->\nA.\n\n<!-- /cookie-notice -->\n\n<!-->\n\n<!--->\n\n<!-- over\n\nlines --> text <!-- done -->\n\nBelow."];
    }

    #[DataProvider('undamaged')]
    public function testATextWithoutDamageIsRenderedAsBefore(string $markdown): void
    {
        self::assertSame($this->renderer()->toSafeHtml($markdown), $this->html($markdown));
    }

    /** Whoever takes sections out has to ask first whether a comment is damaged, and whoever asks what a text shows has to ask like the page. */
    public function testThereIsOneWayFromALegalTextToItsHtml(): void
    {
        self::assertSame(['GetLegalPage.php'], $this->sourcesWith('/PrivacySection::apply\(/'));
        // The starter renders nothing but legal and privacy texts with it. Contents and mails have renderers of their own.
        self::assertSame(['LegalMarkdown.php'], $this->sourcesWith('/(?<!\w)MarkdownRenderer \$/'));
    }

    /** @return list<string> */
    private function sourcesWith(string $pattern): array
    {
        $files = [];

        foreach (new Finder()->files()->in(__DIR__ . '/../../../src')->name('*.php')->contains($pattern) as $file) {
            array_push($files, ...array_fill(0, (int) preg_match_all($pattern, $file->getContents()), $file->getFilename()));
        }

        return $files;
    }

    private function html(string $markdown): string
    {
        return new LegalMarkdown($this->renderer(), new CommonMarkComments())->render($markdown)['html'];
    }

    private function renderer(): MarkdownRenderer
    {
        return self::getContainer()->get(MarkdownRenderer::class);
    }
}
