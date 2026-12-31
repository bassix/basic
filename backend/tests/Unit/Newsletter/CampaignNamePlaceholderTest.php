<?php

declare(strict_types=1);

namespace App\Tests\Unit\Newsletter;

use App\Core\Newsletter\Application\CampaignNamePlaceholder;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class CampaignNamePlaceholderTest extends TestCase
{
    /** @return iterable<string, array{string, ?string, string}> */
    public static function salutations(): iterable
    {
        yield 'stored name' => ['Hallo {{name}},', 'Ada Lovelace', 'Hallo Ada Lovelace,'];

        yield 'no name, no gap' => ['Hallo {{name}},', null, 'Hallo,'];

        yield 'fallback' => ['Hallo {{name|zusammen}},', null, 'Hallo zusammen,'];

        yield 'repeated' => ['A {{name}}, B {{name|reader}}!', null, 'A, B reader!'];

        yield 'empty fallback' => ['A {{name|}},', '', 'A,'];

        yield 'unicode' => ['Hello {{name}}', 'Łucja 李', 'Hello Łucja 李'];

        yield 'horizontal whitespace' => ["Hello\t\u{00A0}{{name}},", null, 'Hello,'];

        yield 'unrelated lines' => ["One\n {{name}}\nTwo", null, "One\n\nTwo"];

        yield 'unknown and expression' => ['{{subscriber.firstName}} {{ "x"|raw }} {{7*7}} {{name}}', 'Ada', '{{subscriber.firstName}} {{ "x"|raw }} {{7*7}} Ada'];

        yield 'markup name' => ['Hello {{name}}', '<script>x</script> [x](https://evil.invalid)', 'Hello <script>x</script> [x](https://evil.invalid)'];

        yield 'markup fallback' => ['Hello {{name|<script>x</script> **reader**}}', null, 'Hello <script>x</script> **reader**'];

        yield 'nested fallback' => ['{{name|{{name}} {{unsubscribeUrl}}}}', null, '{{name}} {{unsubscribeUrl}}'];

        yield 'nonrecursive name' => ['{{name}}', '{{name}} {{name|reader}} https://unsubscribe.invalid/link', '{{name}} {{name|reader}} https://unsubscribe.invalid/link'];

        yield 'unmatched braces' => ['{{unknown {{name', 'Ada', '{{unknown {{name'];
    }

    #[DataProvider('salutations')]
    public function testValuesAreLiteralAndReplacementIsNotRecursive(string $template, ?string $name, string $expected): void
    {
        $tokens = new CampaignNamePlaceholder();
        $protected = $tokens->protect($template, false);
        self::assertSame($expected, $tokens->text($protected, $name));
        self::assertSame(htmlspecialchars($expected, \ENT_QUOTES|\ENT_SUBSTITUTE, 'UTF-8'), $tokens->html($protected, $name));
        self::assertSame($template, $tokens->text($protected, $name, false));

        if (!str_contains($expected, "\n")) {
            self::assertSame($expected, CampaignNamePlaceholder::subject($template, $name));
        }
    }

    public function testSubjectValuesCannotIntroduceHeadersOrControls(): void
    {
        self::assertSame("Hello AdaBcc: x@example.invalid\u{0085}\u{202E}!", CampaignNamePlaceholder::subject('Hello {{name}}!', "Ada\r\nBcc: x@example.invalid\x00\x7F\u{0085}\u{2028}\u{2029}\u{202E}"));
        self::assertSame('Hello reader!', CampaignNamePlaceholder::subject("Hello {{name|read\ner\x01}}!", null));
    }

    public function testSubjectsPreserveEmojiSoftHyphensAndNameJoiners(): void
    {
        $subject = "News 👩‍💻 soft\u{00AD}hyphen";
        $name = "A\u{200C}B\u{200D}C";
        self::assertSame($subject, CampaignNamePlaceholder::subject($subject, $name));
        self::assertSame($subject . ' ' . $name, CampaignNamePlaceholder::subject($subject . ' {{name}}', $name));
        self::assertSame($subject, CampaignNamePlaceholder::subject($subject . ' {{name}}', null));
    }
}
