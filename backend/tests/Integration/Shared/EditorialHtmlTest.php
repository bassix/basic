<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use App\Core\Blog\Application\BlogBody;
use App\Core\Shared\Application\MarkdownRenderer;
use App\Tests\Support\MaskedParts;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HtmlSanitizer\HtmlSanitizerInterface;
use Symfony\Component\Yaml\Yaml;

/** The content and blog profiles share the same HTML and contact boundaries (R-95-05a, R-95-71). */
#[Group('critical')]
final class EditorialHtmlTest extends KernelTestCase
{
    public function testGfmExtrasAndContactMaskingWorkInBothRenderers(): void
    {
        $email = 'canary-autolink-7f3a@example.invalid';
        $source = "~~Outdated~~\n\n- [x] Done\n- [ ] Open\n\nhttps://example.org/secure www.example.org http://example.org/plain ftp://example.org/file\n\n$email\n\n[bad](javascript:alert(1)) [bad](data:text/html,x)";

        foreach ($this->renderBoth($source) as $html) {
            $document = \Dom\HTMLDocument::createFromString($html, \LIBXML_NOERROR);
            self::assertSame('Outdated', $document->querySelector('del')?->textContent);
            self::assertCount(2, $document->querySelectorAll('ul.contains-task-list > li.task-list-item'));
            $inputs = iterator_to_array($document->querySelectorAll('input'));
            self::assertCount(2, $inputs);
            self::assertSame([true, false], array_map(static fn (\Dom\Element $input): bool => $input->hasAttribute('checked'), $inputs));

            foreach ($inputs as $input) {
                self::assertSame('checkbox', $input->getAttribute('type'));
                self::assertTrue($input->hasAttribute('disabled'));
            }
            self::assertSame(['https://example.org/secure', 'https://www.example.org'], array_map(static fn (\Dom\Element $link): ?string => $link->getAttribute('href'), iterator_to_array($document->querySelectorAll('a[href]'))));
            self::assertStringContainsString('http://example.org/plain', $html);
            self::assertStringContainsString('ftp://example.org/file', $html);
            self::assertStringNotContainsString('javascript:', $html);
            self::assertStringNotContainsString('data:', $html);
            self::assertStringNotContainsString($email, $html);
            self::assertStringNotContainsString('mailto:', $html);
            $parts = $document->querySelector('span.bx-contact[data-kind="email"]')?->getAttribute('data-parts');
            self::assertIsString($parts);
            self::assertSame($email, MaskedParts::decode(explode(',', $parts)));
        }

        $code = "~~strike~~ - [x] https://example.org $email";

        foreach ($this->renderBoth("`$code`\n\n```text\n$code\n```") as $html) {
            self::assertSame(2, substr_count(html_entity_decode($html), $code));
            self::assertStringNotContainsString('<del', $html);
            self::assertStringNotContainsString('<input', $html);
            self::assertStringNotContainsString('<a', $html);
            self::assertStringNotContainsString('bx-contact', $html);
        }
    }

    public function testEditorialHtmlFinisherForcesReadOnlyControlsAndRejectsForgedAttributes(): void
    {
        $source = '<ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" checked name="attack" value="attack" onclick="attack()" class="attack" id="bx-content-attack" aria-label="attack">Done</li>'
            . '<li class="task-list-item"><p><input type="checkbox">Open</p></li>'
            . '<li class="task-list-item"><input type="text"><input type="hidden"><input type="submit"><input></li></ul>'
            . '<ul class="contains-task-list attack"><li class="task-list-item attack"><input type="checkbox">Bad classes</li></ul>'
            . '<li class="task-list-item"><input type="checkbox">Orphan</li><input type="checkbox" disabled>';

        foreach (['content', 'blog'] as $profile) {
            $sanitizer = self::getContainer()->get('html_sanitizer.sanitizer.' . $profile);
            self::assertInstanceOf(HtmlSanitizerInterface::class, $sanitizer);

            foreach ([$sanitizer->sanitize($source), $sanitizer->sanitizeFor('body', $source)] as $html) {
                $document = \Dom\HTMLDocument::createFromString($html, \LIBXML_NOERROR);
                $inputs = iterator_to_array($document->querySelectorAll('input'));
                self::assertCount(2, $inputs);

                foreach ($inputs as $input) {
                    self::assertSame('checkbox', $input->getAttribute('type'));
                    self::assertTrue($input->hasAttribute('disabled'));
                    self::assertSame([], array_diff(array_map(static fn (\Dom\Attr $attribute): string => $attribute->name, iterator_to_array($input->attributes)), ['type', 'checked', 'disabled']));
                }
                self::assertStringNotContainsString('attack', $html);
                self::assertSame(1, substr_count($html, 'class="contains-task-list"'));
            }
        }
    }

    public function testEditorialStructureAndAttributesSurviveBothRenderers(): void
    {
        $source = '<article class="content-editorial" id="bx-content-story" lang="en" dir="ltr" title="Story" aria-label="Story">'
            . '<header><h2>Title</h2></header><section><div class="bx-post-gallery"><span>Text</span></div>'
            . '<aside><nav><a href="/en/story" class="bx-button">Read</a></nav></aside><address>Address</address>'
            . '<details open><summary>More</summary><dl><dt>Term</dt><dd>Definition</dd></dl></details>'
            . '<h1>One</h1><h3>Three</h3><h4>Four</h4><h5>Five</h5><h6>Six</h6>'
            . '<p><strong>Strong</strong><em>Emphasis</em><br><code>Inline</code></p><pre><code>Block</code></pre><hr>'
            . '<blockquote>Quote</blockquote><ol><li>Step</li></ol><ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" disabled checked>Task</li></ul>'
            . '<figure class="bx-post-image bx-post-image-full"><img src="/media/a.webp" srcset="/media/a.webp 640w, https://example.org/b.webp 1280w" alt="Photo" width="640" height="480"><figcaption>Caption</figcaption></figure>'
            . '<table><caption>Data</caption><colgroup><col span="2"></colgroup><thead><tr><th scope="col">A</th></tr></thead><tbody><tr><td colspan="2">B</td></tr></tbody><tfoot><tr><td>C</td></tr></tfoot></table>'
            . '<p><b>B</b><i>I</i><u>U</u><s>S</s><del>D</del><ins>I</ins><mark>M</mark><small>S</small><sub>S</sub><sup>S</sup><abbr title="Abbreviation">A</abbr><cite>C</cite><q>Q</q><kbd>K</kbd><samp>S</samp><var>V</var><time datetime="2031-01-01">T</time><dfn>D</dfn></p></section><footer>End</footer></article>';

        foreach ($this->renderBoth($source) as $html) {
            // Keep full allowlist coverage after the Markdown guide retired its raw HTML demo.
            /** @var array{framework: array{html_sanitizer: array{sanitizers: array{content: array{allow_elements: array<string, list<string>>}}}}} $config */
            $config = Yaml::parseFile(__DIR__ . '/../../../config/packages/framework.yaml');

            foreach (array_keys($config['framework']['html_sanitizer']['sanitizers']['content']['allow_elements']) as $element) {
                self::assertMatchesRegularExpression('/<' . $element . '(?:\s|>)/', $html, $element);
            }

            foreach (['<article', 'class="content-editorial"', 'id="bx-content-story"', 'lang="en"', 'dir="ltr"', 'title="Story"', 'aria-label="Story"', '<header>', '<section>', '<aside>', '<nav>', '<span>Text</span>', '<details', '<summary>More</summary>', '<dl>', '<dt>', '<dd>', '<figure', '<figcaption>Caption</figcaption>', '<table>', '<caption>Data</caption>', '<colgroup>', '<col span="2"', '<thead>', '<tbody>', '<tfoot>', '<footer>'] as $allowed) {
                self::assertStringContainsString($allowed, $html, $allowed);
            }

            foreach (['b', 'i', 'u', 's', 'del', 'ins', 'mark', 'small', 'sub', 'sup', 'abbr', 'cite', 'q', 'kbd', 'samp', 'var', 'time', 'dfn'] as $tag) {
                self::assertStringContainsString('</' . $tag . '>', $html);
            }
            self::assertStringContainsString('src="/media/a.webp"', $html);
            self::assertStringContainsString('srcset="/media/a.webp 640w, https://example.org/b.webp 1280w"', $html);
            self::assertStringContainsString('alt="Photo" width="640" height="480"', $html);
            self::assertStringContainsString('class="bx-button" rel="noopener noreferrer"', $html);
        }
    }

    public function testSourceClassesCannotClaimContactDecodingOrOverlayThePage(): void
    {
        $source = '<div class="content-story fixed absolute sticky inset-0 inset-x-0 -inset-1 z-50 md:fixed !fixed [position:fixed] editorial">Safe</div>'
            . '<span class="bx-contact BX-CONTACT Bx-CoNtAcT content-note" data-kind="email" data-parts="Zm9v">Untrusted</span>'
            . '<figure class="bx-post-image bx-post-image-left bx-post-image-lightbox fixed"><div class="bx-post-gallery bx-post-gallery-lightbox">Media</div></figure>';

        foreach ($this->renderBoth($source) as $html) {
            $document = \Dom\HTMLDocument::createFromString($html, \LIBXML_NOERROR);
            self::assertSame('content-story', $document->querySelector('div')?->getAttribute('class'));
            $span = $document->querySelector('span');
            self::assertInstanceOf(\Dom\Element::class, $span);
            self::assertSame('content-note', $span->getAttribute('class'));
            self::assertSame('Untrusted', $span->textContent);
            self::assertSame('bx-post-image bx-post-image-left bx-post-image-lightbox', $document->querySelector('figure')?->getAttribute('class'));
            self::assertSame('bx-post-gallery bx-post-gallery-lightbox', $document->querySelector('figure > div')?->getAttribute('class'));
            self::assertStringNotContainsString('data-kind', $html);
            self::assertStringNotContainsString('data-parts', $html);
        }
    }

    public function testOnlyOpeningBoldTextGetsTheEditorialRule(): void
    {
        $source = <<<'MD'
            **Opening** word

            A **later** word

            <p class="content-note"> &nbsp;<!-- --><br><strong>After space</strong></p>
            <p class="bx-content-lead content-note">Before<br><!-- --><strong>Later</strong></p>
            <p><a href="/page">Link</a><strong>Later</strong></p>
            <p><img src="/image.jpg" alt="Photo"><strong>Later</strong></p>
            <p><strong> </strong>Empty</p>
            MD;

        foreach ($this->renderBoth($source) as $html) {
            $document = \Dom\HTMLDocument::createFromString($html, \LIBXML_NOERROR);
            self::assertCount(7, $document->querySelectorAll('p > strong'));
            self::assertCount(2, $document->querySelectorAll('p.bx-content-lead'));
            self::assertSame('Opening', $document->querySelector('p.bx-content-lead > strong')?->textContent);
            self::assertSame('After space', $document->querySelector('p.content-note.bx-content-lead > strong')?->textContent);
        }

        foreach ($this->renderBoth('<p class="bx-content-lead">Forged</p>') as $html) {
            self::assertStringNotContainsString('bx-content-lead', $html);
        }
    }

    public function testNumberedStepDesignRequiresTheExplicitClassOnAnOrderedList(): void
    {
        $source = "1. Ordinary step\n\n<ol class=\"bx-content-steps fixed bx-contact content-process\"><li>Designed step</li></ol>\n\n<div class=\"bx-content-steps\">Ordinary text</div>";

        foreach ($this->renderBoth($source) as $html) {
            $document = \Dom\HTMLDocument::createFromString($html, \LIBXML_NOERROR);
            self::assertNull($document->querySelector('ol')?->getAttribute('class'));
            self::assertSame('bx-content-steps content-process', $document->querySelector('ol.bx-content-steps')?->getAttribute('class'));
            self::assertSame('Designed step', $document->querySelector('ol.bx-content-steps > li')?->textContent);
            self::assertSame('', $document->querySelector('div')?->getAttribute('class'));
            self::assertStringNotContainsString('fixed', $html);
            self::assertStringNotContainsString('bx-contact', $html);
        }
    }

    public function testOversizedTextNodesKeepProseWithoutLeakingContacts(): void
    {
        $email = 'canary-hostile-html@example.invalid';
        $phone = '+49 211 7654321';
        $source = '<div>' . str_repeat('a.', 20000) . " $email $phone</div><p>Keep</p><p>$email</p>";

        foreach ($this->renderBoth($source) as $html) {
            self::assertStringNotContainsString($email, $html);
            self::assertStringNotContainsString($phone, $html);
            self::assertStringContainsString(str_repeat('a.', 20000), $html);
            self::assertStringContainsString('<p>Keep</p>', $html);
            $document = \Dom\HTMLDocument::createFromString($html, \LIBXML_NOERROR);
            $parts = $document->querySelector('span.bx-contact')?->getAttribute('data-parts');
            self::assertIsString($parts);
            self::assertSame($email, MaskedParts::decode(explode(',', $parts)));
        }
    }

    public function testActiveHtmlUnsafeUrlsAndUnprefixedIdsNeverReachOutput(): void
    {
        $source = '<script>attack()</script><style>attack{display:none}</style><div style="color:red" onclick="attack()">Safe</div>'
            . '<img src="javascript:attack()" onerror="attack()"><img src="data:text/html,attack"><img src="//evil.example/a">'
            . '<img srcset="/media/a.webp 640w, data:image/png;base64,AAAA 1280w"><img srcset="/\evil.example/a 1x">'
            . '<a href="javascript:attack()">Bad</a><a href="data:text/html,attack">Bad</a>'
            . '<iframe src="https://evil.example">attack</iframe><object data="https://evil.example">attack</object><embed src="/attack">'
            . '<form><input><button>attack</button><select><option>attack</option></select><textarea>attack</textarea></form><input type="checkbox">'
            . '<svg onload="attack()"><text>attack</text></svg><math><mi>attack</mi></math>'
            . '<base href="https://evil.example"><meta content="attack"><link href="/attack">'
            . '<div id="location">No clobber</div><h3 id="bx-content-bad.dot">Bad ID</h3><div id="bx-content-Upper">Bad ID</div>';

        foreach ($this->renderBoth($source) as $html) {
            foreach (['<script', 'attack', 'onerror', 'onclick', 'javascript:', 'data:', 'src="//', '<iframe', '<object', '<embed', '<style', 'style=', '<form', '<input', '<button', '<select', '<textarea', '<svg', '<math', '<base', '<meta', '<link', 'id='] as $forbidden) {
                self::assertStringNotContainsString($forbidden, $html, $forbidden);
            }
            self::assertStringContainsString('<div>Safe</div>', $html);
        }
    }

    public function testRawContactsAndEncodedLinksAreMaskedAndContactAttributesDropped(): void
    {
        $email = 'canary-html-7f3a@example.invalid';
        $phone = '+49 211 7654321';
        $source = '<div>Reach <b>' . str_replace('@', '&#64;', $email) . '</b> or <span>' . $phone . '</span>. '
            . '<a href="mAiLtO:canary-html-7f3a%40example.invalid?subject=Hello">Different label</a>'
            . '<a href="tEl:%2B492117654321">Call</a>'
            . '<img src="/media/a.webp" alt="' . $email . '" title="' . $phone . '" aria-label="' . $email . '">'
            . '<span title="Keep" aria-description="' . $phone . '">Safe</span>'
            . '<a href="https://example.org/a@b.invalid/0211/123456">URL</a>'
            . '<a href="/en/contact">' . $email . '</a>'
            . '<span title="&#xE002;0&#xE003;">&#57346;0&#57347; &#57346;0&#57347 &#xE002;0&#xE003;</span></div>';

        foreach ($this->renderBoth($source) as $html) {
            preg_match_all('/data-parts="([^"]+)"/', $html, $parts);
            self::assertSame([$email, $phone, $email, '+492117654321'], array_map(static fn (string $part): string => MaskedParts::decode(explode(',', $part)), $parts[1]));

            foreach ([$email, $phone, base64_encode($email), strrev($email), 'Different label', 'mailto:', 'tel:', 'alt=', 'aria-label=', 'aria-description=', "\u{E002}", "\u{E003}"] as $forbidden) {
                self::assertStringNotContainsString($forbidden, $html);
            }
            self::assertStringContainsString('title="Keep"', $html);
            self::assertStringContainsString('href="https://example.org/a@b.invalid/0211/123456"', html_entity_decode($html));
        }

        foreach ($this->renderBoth('<pre><code>' . $email . ' ' . $phone . '</code></pre>') as $code) {
            self::assertStringContainsString($email . ' ' . $phone, html_entity_decode($code));
            self::assertStringNotContainsString('bx-contact', $code);
        }

        foreach ($this->renderBoth('Raw <code>[Call](mailto:' . $email . ')</code> text') as $code) {
            self::assertStringNotContainsString('data-parts=', $code);
            self::assertStringNotContainsString('mailto:', $code);
        }
    }

    /** @return list<string> */
    private function renderBoth(string $markdown): array
    {
        $content = self::getContainer()->get(MarkdownRenderer::class);
        $blog = self::getContainer()->get(BlogBody::class);
        self::assertInstanceOf(MarkdownRenderer::class, $content);
        self::assertInstanceOf(BlogBody::class, $blog);

        return [$content->toSafeHtml($markdown), $blog->toSafeHtml($markdown, 'en')];
    }
}
