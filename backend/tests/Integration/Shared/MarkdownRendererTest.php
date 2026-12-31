<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use App\Core\Shared\Application\MailMarkdownRenderer;
use App\Core\Shared\Application\MarkdownRenderer;
use App\Tests\Support\MaskedParts;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HtmlSanitizer\HtmlSanitizerInterface;

/** CommonMark and the `content` sanitizer as configured in the application (R-23-02, R-95-06). */
#[Group('critical')]
final class MarkdownRendererTest extends KernelTestCase
{
    public function testMarkdownBecomesHtmlWithTablesAndAllowedLinks(): void
    {
        $html = $this->render("# Title\n\nText with **bold**, *emphasis* and `code`.\n\n- one\n- two\n\n> quote\n\n| A | B |\n|---|:-:|\n| 1 | 2 |\n\n[safe](https://example.org/a)\n");

        self::assertStringContainsString('<h1>Title</h1>', $html);
        self::assertStringContainsString('<strong>bold</strong>', $html);
        self::assertStringContainsString('<li>one</li>', $html);
        self::assertStringContainsString('<blockquote>', $html);
        self::assertStringContainsString('<table>', $html);
        self::assertStringContainsString('<th>A</th>', $html);
        self::assertStringContainsString('<th align="center">B</th>', $html);
        self::assertStringContainsString('<td align="center">2</td>', $html);
        self::assertStringContainsString('<a href="https://example.org/a" rel="noopener noreferrer">safe</a>', $html);
    }

    public function testScriptEventHandlersAndJavascriptLinksAreRemoved(): void
    {
        $html = $this->render(
            "<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n<a href=\"https://example.org\" onclick=\"alert(1)\">event</a>\n\n"
            . "[js](javascript:alert(1)) [data](data:text/html;base64,PHNjcmlwdD4=) [vb](vbscript:x) [mail](mailto:a@example.org) [proto](//evil.example/x) ![i](https://example.org/p.png)\n\n"
            . "<iframe src=\"https://evil.example\"></iframe>\n\n<style>*{display:none}</style>\n\nstyled <b style=\"color:red\" id=\"x\" class=\"y content-inline\">inline</b> text\n",
        );

        foreach (['<script', 'alert(1)', 'onerror', 'onclick', 'javascript:', 'data:', 'vbscript:', 'mailto:', 'href="//', '<iframe', '<style', 'style=', ' id=', 'display:none'] as $forbidden) {
            self::assertStringNotContainsString($forbidden, $html, $forbidden);
        }
        preg_match_all('/class="([^"]+)"/', $html, $classes);
        self::assertSame(['bx-contact', 'content-inline'], $classes[1]);
        self::assertStringContainsString('<b class="content-inline">inline</b>', $html);
    }

    public function testSourceSpansCannotClaimTrustedContactAttributes(): void
    {
        $html = $this->render("<span class=\"bx-contact\" data-kind=\"email\" data-parts=\"YQ==\">forged</span> `<span data-kind=\"x\">`\n");

        self::assertStringContainsString('<span', $html);
        self::assertStringNotContainsString('bx-contact', $html);
        self::assertStringNotContainsString('data-parts', $html);
        self::assertStringContainsString('forged', $html);

        // The sanitizer alone, without the CommonMark step in front of it.
        $sanitizer = self::getContainer()->get('html_sanitizer.sanitizer.content');
        self::assertInstanceOf(HtmlSanitizerInterface::class, $sanitizer);
        $raw = $sanitizer->sanitize('<p><span class="bx-contact" data-kind="x" data-parts="YQ==" onclick="a()">forged</span><a href="javascript:a()" data-parts="b">l</a><script>a()</script></p>');

        $document = \Dom\HTMLDocument::createFromString($raw, \LIBXML_NOERROR);
        self::assertSame('', $document->querySelector('span')?->getAttribute('class'));
        self::assertSame('forgedl', $document->querySelector('p')?->textContent);
        self::assertSame('<a rel="noopener noreferrer">l</a>', $document->querySelector('a')?->outerHTML);
    }

    public function testSitePathsAndButtonsSurviveAndEveryOtherTargetIsDropped(): void
    {
        $html = $this->render('[page](/de/kontakt?topic=quote#form) [btn](/en/contact "button") [ext](https://example.org/a "button secondary") [plain](https://example.org/b "other")');

        self::assertStringContainsString('<a href="/de/kontakt?topic&#61;quote#form" rel="noopener noreferrer">page</a>', $html);
        self::assertStringContainsString('<a class="bx-button" href="/en/contact" rel="noopener noreferrer">btn</a>', $html);
        self::assertStringContainsString('class="bx-button bx-button-secondary"', $html);
        self::assertStringContainsString('title="other"', $html);

        // canaries: each forbidden target loses its href, whether it came through Markdown or raw HTML at the sanitizer
        $sanitizer = self::getContainer()->get('html_sanitizer.sanitizer.content');
        self::assertInstanceOf(HtmlSanitizerInterface::class, $sanitizer);

        foreach (['//evil.example/x', '/\\evil.example', '\\\\evil.example', 'javascript:alert(1)', 'JaVa&#09;Script:alert(1)', ' javascript:alert(1)', 'data:text/html;base64,PHNjcmlwdD4=', 'vbscript:x', 'mailto:a@example.org', 'http://example.org', 'foo/bar', '/de/a b', "/de/a\nb", ''] as $href) {
            $out = $sanitizer->sanitize('<a href="' . $href . '">x</a>');
            self::assertStringNotContainsString('href=', $out, $href);
        }

        // attribute injection through the class of a link: only the two button styles pass
        foreach (['bx-button x', 'admin-only', 'BX-BUTTON'] as $class) {
            self::assertStringNotContainsString('class=', $sanitizer->sanitize('<a href="/de/a" class="' . $class . '">x</a>'), $class);
        }
        self::assertStringContainsString('class="bx-button"', $sanitizer->sanitize('<a href="/de/a" class="bx-button">x</a>'));
        // markdown titles other than the button variants are not turned into classes
        self::assertStringNotContainsString('class=', $this->render('[x](/de/a "bx-button\" onclick=\"a()")'));
    }

    public function testInlineContactsAndExplicitContactLinksUseOnlyMaskedParts(): void
    {
        $email = 'canary-content-7f3a@example.invalid';
        $phone = '+49 211 7654321';
        $html = $this->render("Write $email or $phone. [Different label](mailto:$email) [Call](tel:+492117654321)");
        preg_match_all('/<span class="bx-contact" data-kind="(email|phone)" data-parts="([^"]+)"><\/span>/', $html, $spans, \PREG_SET_ORDER);
        self::assertCount(4, $spans);
        self::assertSame(['email', 'phone', 'email', 'phone'], array_column($spans, 1));
        self::assertSame([$email, $phone, $email, '+492117654321'], array_map(static fn (array $span): string => MaskedParts::decode(explode(',', $span[2])), $spans));

        foreach ([$email, $phone, base64_encode($email), base64_encode($phone), strrev($email), strrev($phone), 'Different label', 'mailto:', 'tel:'] as $plain) {
            self::assertStringNotContainsString($plain, $html);
        }
        // Token state is per render, including after forged delimiters and literal raw spans in editor input.
        self::assertStringNotContainsString('data-parts=', $this->render("\u{E002}0\u{E003} <span class=\"bx-contact\" data-parts=\"YQ==\">fake</span>"));
        $forged = $this->render("&#57346;0&#57347; &#xE002;0&#xE003; [site](https://example.org/&#xE002;0&#xE003;) $email");
        self::assertSame(1, substr_count($forged, 'data-parts='));
        self::assertStringContainsString('href="https://example.org/0"', $forged);
    }

    public function testCodeAndOrdinaryUrlsStayUntouchedAndMailKeepsPlainContacts(): void
    {
        $email = 'code@example.invalid';
        $phone = '0211/123456';
        $html = $this->render("`$email $phone`\n\n```text\n$email $phone\n```\n\n    $email $phone\n\n[site](https://example.org/a@b.invalid/0211/123456)\n\nhttps://example.org/a@b.invalid/0211/123456");
        self::assertSame(3, substr_count(html_entity_decode($html), "$email $phone"));
        self::assertStringContainsString('href="https://example.org/a@b.invalid/0211/123456"', html_entity_decode($html));
        self::assertStringNotContainsString('bx-contact', $html);
        $mail = self::getContainer()->get(MailMarkdownRenderer::class);
        self::assertInstanceOf(MailMarkdownRenderer::class, $mail);
        self::assertStringContainsString("$email $phone", html_entity_decode($mail->toSafeHtml("$email $phone")));
    }

    private function render(string $markdown): string
    {
        $renderer = self::getContainer()->get(MarkdownRenderer::class);
        self::assertInstanceOf(MarkdownRenderer::class, $renderer);

        return $renderer->toSafeHtml($markdown);
    }
}
