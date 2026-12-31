<?php

declare(strict_types=1);

namespace App\Tests\Integration\Newsletter;

use App\Core\Media\Application\MediaReferences;
use App\Core\Newsletter\Application\CampaignMailContent;
use App\Core\Newsletter\Application\CampaignRecipients;
use App\Core\Newsletter\Application\CampaignRenderer;
use App\Core\Newsletter\Application\Campaigns;
use App\Core\Newsletter\Domain\Campaign;
use App\Core\Newsletter\Domain\CampaignRecipient;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\MailMarkdownRenderer;
use App\Core\Shared\Application\NotificationRequest;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

final class CampaignMailContentTest extends KernelTestCase
{
    public function testNewsletterKeepsItsSeparateMailMarkdownPolicy(): void
    {
        $mail = self::getContainer()->get(MailMarkdownRenderer::class);
        self::assertInstanceOf(MailMarkdownRenderer::class, $mail);
        $renderer = new CampaignRenderer($mail, 'https://example.com', self::createStub(MediaReferences::class));
        $rendered = $renderer->render("**News**\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n[Visit](/en/news)\n\nContact news@example.invalid\n\n~~Original~~\n\n- [x] Done\n\n<input type=\"checkbox\"><del>Raw</del>\n\n[Unsubscribe]({{unsubscribeUrl}})");
        self::assertStringContainsString('<strong>News</strong>', $rendered['html']);
        self::assertStringContainsString('<table>', $rendered['html']);
        self::assertStringContainsString('href="https://example.com/en/news"', $rendered['html']);
        self::assertStringContainsString('news@example.invalid', html_entity_decode($rendered['html']));
        self::assertStringContainsString('~~Original~~', $rendered['html']);
        self::assertStringContainsString('[x] Done', $rendered['html']);
        self::assertStringNotContainsString('<input', $rendered['html']);
        self::assertStringNotContainsString('<del', $rendered['html']);
        self::assertStringNotContainsString('bx-contact', $rendered['html']);
        self::assertStringContainsString(CampaignRenderer::SENTINEL, $rendered['html']);
        self::assertStringContainsString('Visit (https://example.com/en/news)', $rendered['text']);
    }

    /**
     * A document of the library is linked by its id (#2598): the mail gets the absolute address the document has when
     * the mail is rendered. A document that is not public keeps its words, and `media:` never reaches a recipient.
     */
    public function testADocumentLinkedByItsIdGetsItsAbsoluteAddressAndKeepsOnlyItsWordsWhileItIsNotPublic(): void
    {
        $mail = self::getContainer()->get(MailMarkdownRenderer::class);
        self::assertInstanceOf(MailMarkdownRenderer::class, $mail);
        $public = '0190aaaa-0000-7000-8000-0000000000d1';
        $withdrawn = '0190aaaa-0000-7000-8000-0000000000d2';
        $address = '/media/' . $public . '/d1-' . str_repeat('c', 64) . '/price-list.pdf';
        $asked = [];
        $media = self::createStub(MediaReferences::class);
        $media->method('publicDocuments')->willReturnCallback(static function (array $ids) use (&$asked, $public, $address): array {
            $asked = [...$asked, ...$ids];

            return in_array($public, array_map(strtolower(...), $ids), true) ? [$public => $address] : [];
        });
        $renderer = new CampaignRenderer($mail, 'https://example.com', $media);
        $source = 'Read the [price **list**](media:' . strtoupper($public) . '), the [old list](media:' . $withdrawn . '), the [titled list](media:' . $public . ' "PDF") and [no id](media:price-list).'
            . "\n\n[Unsubscribe]({{unsubscribeUrl}})";
        $rendered = $renderer->render($source, 'en');
        self::assertSame(2, substr_count($rendered['html'], 'href="https://example.com' . $address . '"'));
        $bracketed = $renderer->render('The [price \\[2026\\] list](media:' . $public . ').', 'en');
        self::assertStringContainsString('href="https://example.com' . $address . '" rel="noopener noreferrer">price [2026] list</a>', $bracketed['html']);
        self::assertStringContainsString('>price <strong>list</strong></a>', $rendered['html']);
        self::assertStringContainsString('the old list, the', $rendered['html']);
        self::assertStringContainsString('no id', $rendered['html']);
        self::assertStringContainsString('price list (https://example.com' . $address . ')', $rendered['text']);

        foreach (['media:', $withdrawn, 'PDF'] as $forbidden) {
            self::assertStringNotContainsString($forbidden, $rendered['html']);
            self::assertStringNotContainsString($forbidden, $rendered['text']);
        }
        self::assertContains($withdrawn, $asked, 'Every linked document is looked up, also the one that is not public.');

        // Saving and sending refuse the text while one linked document is not public, and say which language.
        $images = new \App\Core\Newsletter\Application\CampaignImages($media, $mail);
        $images->assertPublic(['en' => ['subject' => 'S', 'preheader' => '', 'body' => 'The [price list](media:' . $public . ' "PDF").']]);

        // The third has a label with escaped brackets, as "Link document" writes one for selected words that hold them.
        foreach (['[old](media:' . $withdrawn . ')', '[a](media:' . $public . ') and [b](media:' . strtoupper($withdrawn) . ' "t")', '[the \\[old\\] list](media:' . $withdrawn . ')'] as $body) {
            try {
                $images->assertPublic(['en' => ['subject' => 'S', 'preheader' => '', 'body' => 'Fine.'], 'de' => ['subject' => 'S', 'preheader' => '', 'body' => $body]]);
                self::fail('A document that is not public was accepted: ' . $body);
            } catch (\App\Core\Shared\Application\Rejected $refused) {
                self::assertSame([['field' => 'content.de.body', 'code' => 'document_not_public']], $refused->violations);
            }
        }
    }

    /**
     * The limit of a link label counts characters, so an accented or Chinese label is read like any other (#2598). A
     * `media:` link the server cannot read is refused, never sent without its link.
     */
    public function testALongLabelInAnyScriptIsReadAndALinkThatIsNotUnderstoodIsRefused(): void
    {
        $mail = self::getContainer()->get(MailMarkdownRenderer::class);
        self::assertInstanceOf(MailMarkdownRenderer::class, $mail);
        $public = '0190aaaa-0000-7000-8000-0000000000d1';
        $withdrawn = '0190aaaa-0000-7000-8000-0000000000d2';
        $address = '/media/' . $public . '/d1-' . str_repeat('c', 64) . '/price-list.pdf';
        $media = self::createStub(MediaReferences::class);
        $media->method('publicDocuments')->willReturnCallback(static fn (array $ids): array => in_array($public, $ids, true) ? [$public => $address] : []);
        $renderer = new CampaignRenderer($mail, 'https://example.com', $media);
        $images = new \App\Core\Newsletter\Application\CampaignImages($media, $mail);
        $check = static function (string $body) use ($images): array {
            try {
                $images->assertPublic(['en' => ['subject' => 'S', 'preheader' => '', 'body' => $body]]);
            } catch (\App\Core\Shared\Application\Rejected $refused) {
                return array_column($refused->violations, 'code');
            }

            return [];
        };
        // As many characters as a label may have, far more bytes than that.
        $label = str_repeat('éż漢ü ', 99) . 'éż漢ü!';
        self::assertSame(\App\Core\Newsletter\Application\CampaignImages::LABEL_LIMIT, mb_strlen($label));

        self::assertSame([], $check('[' . $label . '](media:' . $public . ')'));
        self::assertStringContainsString('href="https://example.com' . $address . '" rel="noopener noreferrer">' . $label . '</a>', html_entity_decode($renderer->render('[' . $label . '](media:' . $public . ')', 'en')['html']));
        self::assertSame(['document_not_public'], $check('[' . $label . '](media:' . $withdrawn . ')'));
        $gone = html_entity_decode($renderer->render('[' . $label . '](media:' . $withdrawn . ')', 'en')['html']);
        self::assertStringContainsString($label, $gone);
        self::assertStringNotContainsString('<a ', $gone);

        foreach ([$public, $withdrawn] as $id) {
            foreach ([
                '[' . $label . 'x](media:' . $id . ')',
                "[two\nlines](media:" . $id . ')',
                '[a [nested] label](media:' . $id . ')',
                '[single quoted title](media:' . $id . " 'PDF')",
                "[by reference][1]\n\n[1]: media:" . $id,
                '<media:' . $id . '>',
                '![an image with a title](media:' . $id . ' "t")',
                '![' . str_repeat('é', 201) . '](media:' . $id . ')',
            ] as $body) {
                self::assertSame(['media_link_invalid'], $check($body), $body);
            }
        }
        // An example inside code is no link: nothing to refuse.
        self::assertSame([], $check('Write `[a [b] c](media:' . $withdrawn . ")` like this:\n\n```\n<media:" . $withdrawn . ">\n```"));
    }

    /**
     * The check and the renderer count a label on the text as written: a placeholder is longer as a marker than as
     * written, and an accepted link must not disappear for that (#2598).
     */
    public function testALinkWithAPlaceholderAtTheLabelLimitIsAcceptedAndSent(): void
    {
        $mail = self::getContainer()->get(MailMarkdownRenderer::class);
        self::assertInstanceOf(MailMarkdownRenderer::class, $mail);
        $document = '0190aaaa-0000-7000-8000-0000000000d1';
        $picture = '0190aaaa-0000-7000-8000-0000000000e1';
        $address = '/media/' . $document . '/d1-' . str_repeat('c', 64) . '/price-list.pdf';
        $media = self::createStub(MediaReferences::class);
        $media->method('publicDocuments')->willReturn([$document => $address]);
        $media->method('publicImages')->willReturn([$picture => ['variants' => [['url' => '/media/picture.webp', 'width' => 480, 'height' => 270, 'mime' => 'image/webp']], 'alt' => '']]);
        $renderer = new CampaignRenderer($mail, 'https://example.com', $media);
        $images = new \App\Core\Newsletter\Application\CampaignImages($media, $mail);
        $image = '![hall](media:' . $picture . ')';

        foreach (['{{name}}', '{{name|reader}}', '{{unsubscribeUrl}}', $image] as $part) {
            $label = str_repeat('a', \App\Core\Newsletter\Application\CampaignImages::LABEL_LIMIT - (($image === $part) ? 40 : mb_strlen($part))) . $part;
            $body = '[' . $label . '](media:' . $document . ')';
            $images->assertPublic(['en' => ['subject' => 'S', 'preheader' => '', 'body' => $body]]);
            $sent = $renderer->personalise($renderer->prepare($body, 'en'), 'https://example.com/leave', name: 'Ada');
            self::assertStringContainsString('href="https://example.com' . $address . '"', $sent['html'], $part);
            self::assertStringContainsString('https://example.com' . $address, $sent['text'], $part);
            self::assertStringNotContainsString('media:', $sent['html'] . $sent['text'], $part);

            if (str_starts_with($part, '{{name')) {
                self::assertStringContainsString('aAda</a>', $sent['html'], $part);
                self::assertStringContainsString('aAda (https://example.com' . $address . ')', $sent['text'], $part);
            }
        }
        // The same count for the alt text of an image at its own limit.
        $body = '![' . str_repeat('a', 192) . '{{name}}](media:' . $picture . ')';
        $images->assertPublic(['en' => ['subject' => 'S', 'preheader' => '', 'body' => $body]]);
        self::assertStringContainsString('<img src="https://example.com/media/picture.webp"', $renderer->render($body, 'en')['html']);
    }

    public function testOnlyATestMailCarriesTheTestMarkInItsSubject(): void
    {
        $content = self::getContainer()->get(CampaignMailContent::class);
        self::assertInstanceOf(CampaignMailContent::class, $content);
        $branding = new BrandingSnapshot('Example Studio', 'en', ['en']);
        $resolve = static fn (array $fields): string => $content->resolve(new NotificationRequest('newsletter', 'preview', 'subscriber', 'recipient@example.invalid', 'en', $branding, ['markdown' => 'Hello', 'subject' => 'Autumn', 'preheader' => '', 'unsubscribeUrl' => 'https://example.invalid/unsubscribe'] + $fields))['subject'];

        self::assertSame('[Test] Autumn', $resolve(['test' => CampaignMailContent::TEST]));
        self::assertSame('Autumn', $resolve([]));
    }

    public function testResolvedSubjectAndBodyPreserveEmojiSoftHyphensAndNameJoiners(): void
    {
        $content = self::getContainer()->get(CampaignMailContent::class);
        self::assertInstanceOf(CampaignMailContent::class, $content);
        $branding = new BrandingSnapshot('Example', 'en', ['en']);
        $subject = "News 👩‍💻 soft\u{00AD}hyphen";
        $name = "A\u{200C}B\u{200D}C";

        foreach (['' => '', ' {{name}}' => ' ' . $name] as $token => $suffix) {
            $rendered = $content->resolve(new NotificationRequest('newsletter', 'preview', 'subscriber', 'recipient@example.invalid', 'en', $branding, ['markdown' => 'Hello {{name}}', 'subject' => $subject . $token, 'name' => $name, 'unsubscribeUrl' => 'https://example.com/leave']));
            self::assertSame($subject . $suffix, $rendered['subject']);
            self::assertSame('Hello ' . $name, $rendered['text']);
            self::assertStringContainsString('Hello ' . $name, $rendered['html']);
        }
    }

    public function testPlaceholdersPreserveMarkdownStructureBeforePersonalisation(): void
    {
        $renderer = self::getContainer()->get(CampaignRenderer::class);
        self::assertInstanceOf(CampaignRenderer::class, $renderer);

        foreach (['{{name}}', '{{name|reader}}', '{{unknown}}'] as $token) {
            foreach (['Ada', null] as $name) {
                $value = '{{unknown}}' === $token ? $token : ($name ?? ('{{name}}' === $token ? '' : 'reader'));

                foreach (['# ' => ['<h1>', '</h1>'], '- ' => ["<ul>\n<li>", "</li>\n</ul>"], '1. ' => ["<ol>\n<li>", "</li>\n</ol>"], '    ' => ['<pre><code>', "\n</code></pre>"]] as $prefix => [$open, $close]) {
                    $prepared = $renderer->prepare($prefix . $token);
                    $personal = $renderer->personalise($prepared, 'https://example.com/leave', name: $name);
                    self::assertSame($open . $value . $close . "\n", $personal['html']);
                    $literal = $renderer->render($prefix . $token);
                    self::assertSame($open . $token . $close . "\n", $literal['html']);
                }
            }
        }
    }

    public function testDensePlaceholdersKeepTheWholeBodyWithinTheRenderingLimit(): void
    {
        $renderer = self::getContainer()->get(CampaignRenderer::class);
        self::assertInstanceOf(CampaignRenderer::class, $renderer);

        foreach (['{{x}} ' => 12000, '{{}}' => 24999, '{{name}}' => 12499] as $token => $count) {
            $body = str_repeat($token, $count) . 'END';
            $rendered = $renderer->render($body);
            self::assertSame($body, $rendered['text']);
            self::assertSame('<p>' . $body . "</p>\n", $rendered['html']);
            $personal = $renderer->personalise($renderer->prepare($body), 'https://example.com/leave', name: 'Ada');
            $expected = str_replace('{{name}}', 'Ada', $body);
            self::assertSame($expected, $personal['text']);
            self::assertSame('<p>' . $expected . "</p>\n", $personal['html']);
        }
    }

    public function testSyntheticAndDeliveryRequestsShareSalutationRendering(): void
    {
        $version = ['subject' => 'Hello {{name}}, Hello {{name|reader}},', 'preheader' => '', 'body' => '**Hello {{name}}, Hello {{name|reader}},**'];
        $campaigns = self::createStub(Campaigns::class);
        $campaigns->method('byId')->willReturn(new Campaign('campaign', 'Personal', ['en' => $version], 'admin', new \DateTimeImmutable()));
        $recipients = self::createStub(CampaignRecipients::class);
        $recipients->method('byRef')->willReturn(new CampaignRecipient('recipient', 'campaign', 'subscriber', 'ref', new \DateTimeImmutable()));
        $content = new CampaignMailContent($campaigns, $recipients, self::getContainer()->get(CampaignRenderer::class));
        $branding = new BrandingSnapshot('Example', 'en', ['en']);

        foreach (['Ada Lovelace', ''] as $name) {
            $fields = ['name' => $name, 'unsubscribeUrl' => 'https://example.com/leave'];
            $resolve = static fn (array $extra): array => $content->resolve(new NotificationRequest('newsletter', 'ref', 'admin-test', 'operator@example.org', 'en', $branding, $extra + $fields));
            $delivery = $resolve([]);
            $preview = $resolve(['markdown' => $version['body'], 'subject' => $version['subject']]);
            self::assertSame($delivery, $preview);
            self::assertSame(array_replace($preview, ['subject' => '[Test] ' . $preview['subject']]), $resolve(['markdown' => $version['body'], 'subject' => $version['subject'], 'test' => CampaignMailContent::TEST]));
        }
    }

    public function testCachedRenderingNeverRetainsAnotherRecipientsNameFallbackOrLinks(): void
    {
        $campaign = new Campaign('campaign', 'Personal', ['en' => ['subject' => 'Hallo {{name}}, Hallo {{name|reader}},', 'preheader' => '', 'body' => 'Hallo {{name}}, Hallo {{name|reader}}, [Leave]({{unsubscribeUrl}}) [Choose]({{preferencesUrl}})']], 'admin', new \DateTimeImmutable());
        $campaigns = self::createStub(Campaigns::class);
        $campaigns->method('byId')->willReturn($campaign);
        $recipients = self::createStub(CampaignRecipients::class);
        $recipients->method('byRef')->willReturn(new CampaignRecipient('recipient', 'campaign', 'subscriber', 'ref', new \DateTimeImmutable()));
        $content = new CampaignMailContent($campaigns, $recipients, self::getContainer()->get(CampaignRenderer::class));
        $branding = new BrandingSnapshot('Example', 'en', ['en', 'de']);

        foreach (['Ada Lovelace', null, 'Grace Hopper', ''] as $index => $name) {
            $fields = ['unsubscribeUrl' => 'https://example.com/leave/' . $index, 'preferencesUrl' => 'https://example.com/choose/' . $index];

            if (null !== $name) {
                $fields['name'] = $name;
            }
            // A legacy request without name and one with an empty name both use the fallback.
            $rendered = $content->resolve(new NotificationRequest('newsletter', 'ref', 'visitor', 'reader@example.org', 'de', $branding, $fields));
            $greeting = 'Hallo' . (null === $name || '' === $name ? '' : ' ' . $name) . ', Hallo ' . (null === $name || '' === $name ? 'reader' : $name) . ',';
            self::assertSame($greeting, $rendered['subject']);

            foreach (['html', 'text'] as $part) {
                self::assertStringContainsString($greeting, $rendered[$part]);
                self::assertStringContainsString($fields['unsubscribeUrl'], $rendered[$part]);
                self::assertStringContainsString($fields['preferencesUrl'], $rendered[$part]);

                foreach (range(0, 3) as $other) {
                    if ($other !== $index) {
                        self::assertStringNotContainsString('https://example.com/leave/' . $other, $rendered[$part]);
                        self::assertStringNotContainsString('https://example.com/choose/' . $other, $rendered[$part]);
                    }
                }
            }
        }
    }

    public function testPreparedNamesAreEscapedAfterMarkdownAndNeverEnterLinks(): void
    {
        $mail = self::getContainer()->get(MailMarkdownRenderer::class);
        self::assertInstanceOf(MailMarkdownRenderer::class, $mail);
        $renderer = new CampaignRenderer($mail, 'https://example.com', self::createStub(MediaReferences::class));
        $prepared = $renderer->prepare('**Hello {{name|reader}},** [Kept](https://example.com/ok) [Blocked](https://example.com/{{name}}) [Unsubscribe]({{unsubscribeUrl}}) [Preferences]({{preferencesUrl}})');

        foreach ([null, 'Ada Lovelace', '<script>alert(1)</script> & "x"', '[click](https://evil.invalid)', '{{name}} {{unsubscribeUrl}} ' . CampaignRenderer::SENTINEL, CampaignRenderer::PREFERENCES_SENTINEL] as $name) {
            $rendered = $renderer->personalise($prepared, 'https://example.com/unsubscribe?a=1&b=2', 'https://example.com/preferences', $name);
            $value = $name ?? 'reader';
            self::assertStringContainsString('<strong>Hello ' . htmlspecialchars($value, \ENT_QUOTES|\ENT_SUBSTITUTE, 'UTF-8') . ',</strong>', $rendered['html']);
            self::assertStringContainsString('Hello ' . $value . ',', $rendered['text']);
            preg_match_all('/href="([^"]*)"/', $rendered['html'], $links);
            self::assertSame(['https://example.com/ok', 'https://example.com/', 'https://example.com/unsubscribe?a=1&amp;b=2', 'https://example.com/preferences'], $links[1]);
            self::assertStringNotContainsString('<script', $rendered['html']);
            self::assertDoesNotMatchRegularExpression('/B[0-9a-f]{12}N[0-9a-z]+X/', $rendered['html'] . $rendered['text']);
        }
        $missing = $renderer->personalise($renderer->prepare('Hallo {{name}},'), 'https://example.com/unsubscribe');
        self::assertSame(['html' => "<p>Hallo,</p>\n", 'text' => 'Hallo,'], $missing);
        $fallback = '{{name|{{name}} {{unsubscribeUrl}} ' . CampaignRenderer::SENTINEL . ' ' . CampaignRenderer::PREFERENCES_SENTINEL . '}}';
        $renderedFallback = $renderer->personalise($renderer->prepare($fallback), 'https://example.com/unsubscribe');
        self::assertSame(substr($fallback, 7, -2), $renderedFallback['text']);
        $literal = '{{ "<script>x</script> **bold**"|raw }}';
        $rendered = $renderer->render($literal);
        self::assertSame($literal, $rendered['text']);
        self::assertStringContainsString(htmlspecialchars($literal, \ENT_QUOTES|\ENT_SUBSTITUTE, 'UTF-8'), $rendered['html']);
        $unknownLink = $renderer->personalise($renderer->prepare('[Literal](https://example.com/{{unknown}})'), 'https://example.com/unsubscribe');
        self::assertStringContainsString('href="https://example.com/{{unknown}}"', $unknownLink['html']);
        self::assertStringContainsString('https://example.com/{{unknown}}', $unknownLink['text']);
    }
}
