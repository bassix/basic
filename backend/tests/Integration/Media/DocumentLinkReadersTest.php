<?php

declare(strict_types=1);

namespace App\Tests\Integration\Media;

use App\Core\Blog\Application\BlogBody;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Blog\Infrastructure\BlogMediaUsages;
use App\Core\Blog\Infrastructure\Markdown\SanitizingBlogBody;
use App\Core\Blog\Infrastructure\Markdown\SanitizingBlogPreview;
use App\Core\Content\Application\Blocks\BlockValidator;
use App\Core\Content\Application\Blocks\PublicBlocks;
use App\Core\Content\Domain\Block;
use App\Core\Content\Infrastructure\StoredBlockMediaReferences;
use App\Core\Fixtures\DemoSet;
use App\Core\Fixtures\SetDemo;
use App\Core\Media\Application\MediaAdmin;
use App\Core\Media\Application\MediaPreviews;
use App\Core\Media\Application\MediaReferences;
use App\Core\Media\Domain\DocumentProfile;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Infrastructure\NavigationMediaUsages;
use App\Core\Newsletter\Application\CampaignImages;
use App\Core\Newsletter\Application\CampaignMediaUsages;
use App\Core\Newsletter\Application\CampaignRenderer;
use App\Core\Newsletter\Domain\Campaign;
use App\Core\Shared\Application\MailMarkdownRenderer;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Domain\ContentContacts;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\MariaDBPlatform;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Uid\Uuid;

/**
 * Every way to write a link to a document by its id, with and without a place in the document, in the text and in code,
 * through every reader of it (#2598): both loaders of a content set, the public page of both content models, the staff
 * preview, the newsletter as HTML and as plain text, and the usage scan of the library; then again after a rename and
 * after a withdrawal.
 */
final class DocumentLinkReadersTest extends KernelTestCase
{
    /**
     * `L` stands for the target. `link` is a link for every reader; `not in mail` is one the newsletter refuses, because
     * it takes the one form its editor writes; `code` is an example that no reader may touch.
     */
    private const array NOTATIONS = [
        'raw anchor'               => ['See <a href="L">Archive</a>', 'link'],
        'step card'                => ['<ol class="bx-content-steps"><li><a href="L">Archive</a></li></ol>', 'link'],
        'inline'                   => ['[Archive](L)', 'link'],
        'a title behind it'        => ['[Archive](L "Download")', 'link'],
        'in a list in a quote'     => ['> - **[Archive](L)**', 'link'],
        'behind an example of it'  => ["`[Archive](L)` is written as [Archive](L)\n\n```\n[Archive](L)\n```", 'link'],
        'behind an open code mark' => ['A `[` and then [Archive](L)', 'link'],
        // What the editor writes behind an exclamation mark, and for a title with a pipe in a table.
        'behind an exclamation mark' => ['See! [Archive](L)', 'link'],
        'a pipe in a table cell'     => ["| [A \\| Archive](L) |\n| --- |", 'link'],
        'spaces in the parentheses'  => ['[Archive]( L )', 'not in mail'],
        'angle brackets'             => ['[Archive](<L>)', 'not in mail'],
        'on the next line'           => ["[Archive](\nL\n)", 'not in mail'],
        'full reference'             => ["[Archive][files]\n\n[files]: L", 'not in mail'],
        'collapsed reference'        => ["[Archive][]\n\n[Archive]: <L> 'Download'", 'not in mail'],
        'shortcut reference'         => ["[Archive]\n\n[archive]:\n  L", 'not in mail'],
        'inline code'                => ['Write `[Archive](L)` for it.', 'code'],
        'fenced code'                => ["```\n[Archive](L)\n```", 'code'],
        'fenced with tildes'         => ["~~~md\n[Archive](L \"Download\")\n~~~", 'code'],
        'indented code'              => ["Example:\n\n    [Archive](L)", 'code'],
    ];

    /** As the author writes a place, and as it stands in an address. */
    private const array PLACES = ['' => '', '#page=2' => '#page=2', '#Übersicht' => '#%C3%9Cbersicht', '#a&b=(1)' => '#a&b=(1)'];

    public function testARequiredLinkKeepsItsLabelAfterTrashAndRefusesAnotherSave(): void
    {
        $asset = $this->released();
        $target = 'media:' . $asset->id;
        $input = [['type' => 'cta', 'translations' => ['en' => ['heading' => 'Files', 'label' => 'Archive', 'href' => $target]]]];
        $validator = $this->service(BlockValidator::class);
        $content = Uuid::v7()->toRfc4122();
        $blocks = $validator->validate($content, 'page', $input);
        self::assertSame($target, $blocks[0]->texts['en']['href']);
        self::assertSame(['content'], $this->usages($asset->id, $target));
        $project = $this->service(PublicBlocks::class);
        self::assertStringEndsWith('.pdf', $project->project($blocks, 'en')[0]['fields']['href']);
        $asset->name('new-name');
        $this->entities()->flush();
        self::assertStringEndsWith('/new-name.pdf', $project->projectGroups(['one' => $blocks], 'en')['one'][0]['fields']['href']);
        $asset->trash(['by' => 'test']);
        $this->entities()->flush();
        $fields = $project->project($blocks, 'en')[0]['fields'];
        self::assertSame('Archive', $fields['label']);
        self::assertSame('', $fields['href']);

        try {
            $validator->validate($content, 'page', $input);
            self::fail('A trashed document cannot be linked.');
        } catch (Rejected $error) {
            self::assertContains(['field' => 'blocks.0.translations.en.href', 'code' => 'document_not_public'], $error->violations);
        }
    }

    public function testHiddenUsagesStillProtectTheDocumentWithoutGivingAwayNames(): void
    {
        $asset = $this->released();
        $target = 'media:' . $asset->id;
        $admin = $this->service(MediaAdmin::class);
        $empty = $admin->read($asset->id, '', 1, 10, true);
        $entry = Uuid::v7()->toRfc4122();
        $this->service(Connection::class)->insert('navigation_entry', ['id' => $entry, 'labels' => '{"en":"Private label"}', 'target_type' => 'link', 'target_value' => strtoupper($target), 'visible' => 1, 'new_tab' => 0, 'access_groups' => '[]'], ['visible' => \Doctrine\DBAL\Types\Types::BOOLEAN, 'new_tab' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        $menu = $admin->read($asset->id, '', 1, 10, true);
        self::assertNotSame($empty['revision'], $menu['revision']);
        $campaign = new Campaign(Uuid::v7()->toRfc4122(), 'Private campaign', ['en' => ['subject' => 'Test', 'preheader' => '', 'body' => '<a href="' . $target . '">Archive</a>']], $entry, new \DateTimeImmutable());
        $this->entities()->persist($campaign);
        $this->entities()->flush();

        $both = $admin->read($asset->id, '', 1, 10, true);
        self::assertNotSame($menu['revision'], $both['revision']);
        self::assertSame([], $both['items']);

        foreach ([false, true] as $confirm) {
            try {
                $admin->change($asset->id, null, $asset->version, $confirm, $menu['revision'], 'trash');
                self::fail('A new hidden reference requires fresh confirmation.');
            } catch (Rejected $error) {
                self::assertSame(Rejection::InUse, $error->reason);
                self::assertSame($both, $error->members);
                self::assertFalse($asset->trashed);
            }
        }

        $asset->trash(['by' => 'test']);
        $this->entities()->flush();

        try {
            $admin->change($asset->id, null, $asset->version, true, $menu['revision']);
            self::fail('A stale confirmation cannot purge the document either.');
        } catch (Rejected $error) {
            self::assertSame(Rejection::InUse, $error->reason);
            self::assertSame($both, $error->members);
            self::assertTrue($this->entities()->contains($asset));
        }

        foreach ([$entry => $this->service(NavigationMediaUsages::class), $campaign->id => $this->service(CampaignMediaUsages::class)] as $id => $provider) {
            self::assertSame([], $provider->usages($asset->id));
            $usage = $provider->usages($asset->id, false);
            self::assertSame([$id], array_column($usage, 'id'));
            self::assertStringNotContainsString('Private', $usage[0]['label']);
        }
    }

    public function testHtmlExamplesAndUnsafeAttributesNeverBecomeMailMarkup(): void
    {
        $asset = $this->released();
        $anchor = '<a onclick="bad()" href="media:' . $asset->id . '">Archive</a>';
        self::assertSame(['media_link_invalid'], $this->refusals(str_replace('Archive', str_repeat('a', 501), $anchor)));
        self::assertSame(['media_link_invalid'], $this->refusals(str_replace($asset->id, 'invalid', $anchor)));
        $example = chr(96) . $anchor . chr(96);
        self::assertSame([], $this->newsletter()->linkedMedia($example));
        self::assertSame([], $this->usages($asset->id, $example));
        $body = '<ol><li>' . $anchor . '<img src="https://tracking.invalid/"><script>bad()</script></li></ol>';
        $html = $this->newsletter()->render($body, 'en')['html'];
        self::assertStringContainsString('Archive</a>', $html);
        self::assertStringNotContainsString('bad()', $html);
        self::assertStringNotContainsString('tracking.invalid', $html);
        self::assertStringNotContainsString('onclick', $this->service(BlogBody::class)->toSafeHtml($body, 'en'));
    }

    public function testEveryReaderReadsEveryNotationTheSameWay(): void
    {
        $asset = $this->released();
        $wrong = [];

        foreach (['released', 'renamed', 'withdrawn'] as $state) {
            if ('renamed' === $state) {
                $asset->name('new-name');
                $this->entities()->flush();
            } elseif ('withdrawn' === $state) {
                $asset->decideRelease(null, ['by' => 'test']);
                $this->entities()->flush();
            }
            $address = 'withdrawn' === $state ? null : DocumentProfile::path($asset->id, (string) $asset->releasedProfile, 'application/pdf', $asset->publicName);
            self::assertSame('renamed' === $state, str_ends_with((string) $address, '/new-name.pdf'));

            foreach (self::NOTATIONS as $name => [$written, $kind]) {
                foreach (self::PLACES as $place => $encoded) {
                    foreach ($this->read($written, $kind, $asset->id, $place, null === $address ? null : $address . $encoded) as $reader) {
                        $wrong[] = $state . ', ' . $name . ' ' . $place . ': ' . $reader;
                    }
                }
            }
        }
        self::assertSame([], $wrong);
    }

    public function testTheSameTextFollowsOnlyTheReleasedDocument(): void
    {
        $asset = $this->released();
        $text = '[Archive](L)';
        $old = DocumentProfile::path($asset->id, (string) $asset->releasedProfile, 'application/pdf', $asset->publicName);
        self::assertSame([], $this->read($text, 'link', $asset->id, '', $old));
        $asset->replaceDocument(hash('sha256', 'second'), 6);
        $this->entities()->flush();
        self::assertSame([], $this->read($text, 'link', $asset->id, '', $old));
        $asset->decideRelease([['name' => 'versioned', 'mime' => 'application/pdf', 'width' => 0, 'height' => 0, 'bytes' => 6, 'checksum' => $asset->hash]], ['by' => 'test']);
        $this->entities()->flush();
        $new = DocumentProfile::path($asset->id, DocumentProfile::token($asset->hash), 'application/pdf', $asset->publicName);
        self::assertNotSame($old, $new);
        self::assertSame([], $this->read($text, 'link', $asset->id, '', $new));
        $asset->decideRelease(null, ['by' => 'test']);
        $this->entities()->flush();
        self::assertSame([], $this->read($text, 'link', $asset->id, '', null));
    }

    public function testAnImageExampleInCodeIsNoImageOfANewsletter(): void
    {
        $body = 'Write `![hall](media:0190aaaa-0000-7000-8000-0000000000e1)` for a picture.';
        self::assertSame([], $this->refusals($body));
        $sent = $this->newsletter()->render($body, 'en');
        self::assertStringContainsString('<code>![hall](media:0190aaaa-0000-7000-8000-0000000000e1)</code>', $sent['html']);
        self::assertSame([], $this->newsletter()->linkedMedia($body));
    }

    /** What no URL fragment may hold makes no link: the content keeps the words, the newsletter refuses the text. */
    public function testATargetWithSomethingElseBehindTheIdIsNoLink(): void
    {
        $asset = $this->released();

        foreach (['#a#b', '?page=2', '/page-2'] as $behind) {
            $body = '[Archive](media:' . $asset->id . $behind . ')';
            $html = $this->service(BlogBody::class)->toSafeHtml($body, 'en');
            self::assertStringContainsString('Archive', $html, $behind);
            self::assertStringNotContainsString('<a ', $html, $behind);
            self::assertSame(['media_link_invalid'], $this->refusals($body), $behind);
        }
    }

    /**
     * A reader puts out the address of a document exactly when the usage scan of posts, blocks and current snapshots names
     * it, whatever way the target is written: each character of `media:<id>` escaped or written as an entity, too.
     */
    public function testAReaderPutsOutAnAddressExactlyWhenTheUsageScanNamesTheDocument(): void
    {
        $asset = $this->released();
        $address = DocumentProfile::path($asset->id, (string) $asset->releasedProfile, 'application/pdf', $asset->publicName);
        $target = 'media:' . $asset->id;
        $post = new Post(Uuid::v7()->toRfc4122(), []);
        $translation = new PostTranslation(Uuid::v7()->toRfc4122(), $post->id, 'en', 'Scan', 'scan', '', 'Scan');
        $this->entities()->persist($post);
        $this->entities()->persist($translation);
        $this->entities()->flush();
        $db = $this->service(Connection::class);
        $block = Uuid::v7()->toRfc4122();
        $inBlock = Uuid::v7()->toRfc4122();
        $inSnapshot = Uuid::v7()->toRfc4122();
        $inBody = Uuid::v7()->toRfc4122();
        $db->insert('content_block', ['block_id' => $block, 'content_id' => $inBlock, 'position' => 0, 'type' => 'text', 'type_version' => 1, 'shared' => '[]', 'omitted_in' => '[]']);
        $db->insert('content_block_text', ['block_id' => $block, 'locale' => 'en', 'fields' => '{}']);

        foreach ([$inSnapshot, $inBody] as $content) {
            $db->insert('content_snapshot', ['id' => $content, 'content_id' => $content, 'locale' => 'en', 'kind' => 'published', 'blocks' => '[]', 'title' => 'Scan', 'slug' => 'scan', 'excerpt' => '', 'body_markdown' => '', 'noindex' => 0, 'nofollow' => 0, 'digest' => str_repeat('a', 64), 'created_at' => '2031-01-01 00:00:00']);
            $db->insert('content_language_state', ['content_id' => $content, 'locale' => 'en', 'state' => 'published', 'version' => 1, 'published_snapshot_id' => $content]);
        }
        $table = $this->entities()->getClassMetadata(PostTranslation::class);
        $wrong = [];
        $shown = 0;

        foreach ($this->writings($target) as $name => $text) {
            $json = json_encode(['body' => $text], \JSON_THROW_ON_ERROR);
            $db->update($table->getTableName(), [$table->getColumnName('bodyMarkdown') => $text], ['id' => $translation->id]);
            $db->update('content_block_text', ['fields' => $json], ['block_id' => $block]);
            $db->update('content_snapshot', ['blocks' => json_encode([['translations' => ['en' => ['body' => $text]]]], \JSON_THROW_ON_ERROR)], ['id' => $inSnapshot]);
            $db->update('content_snapshot', ['body_markdown' => $text], ['id' => $inBody]);
            $projected = $this->service(PublicBlocks::class)->project([new Block('a', 'text', 1, [], ['en' => ['body' => $text]])], 'en');
            $readers = [
                'public page of the old model' => $this->service(BlogBody::class)->toSafeHtml($text, 'en'),
                'public page of the new model' => (string) ($projected[0]['fields']['body']['html'] ?? ''),
                'preview'                      => $this->preview()->toSafeHtml($text, 'en'),
            ];
            $puts = array_map(static fn (string $html): bool => str_contains($html, 'href="' . $address), $readers);
            $blocks = $this->service(StoredBlockMediaReferences::class)->contentIds($asset->id);
            $scans = [
                'posts'            => [] !== $this->service(BlogMediaUsages::class)->usages($asset->id, false),
                'blocks'           => \in_array($inBlock, $blocks, true),
                'snapshot blocks'  => \in_array($inSnapshot, $blocks, true),
                'snapshot of body' => \in_array($inBody, $blocks, true),
            ];
            $used = $puts['public page of the old model'];
            $shown += (int) $used;

            foreach ($puts + $scans as $reader => $says) {
                if ($says !== $used) {
                    $wrong[] = $name . ': ' . $reader;
                }
            }
            $sent = $this->newsletter()->render($text, 'en');
            $linked = $this->newsletter()->linkedMedia($text);

            // A disguised image target is no image of the mail either.
            if (str_starts_with($name, 'image, ') && ([] !== $linked || str_contains($sent['html'], '<img'))) {
                $wrong[] = $name . ': image of the newsletter';
            }

            // An image of a document is nothing a mail can show; the mail refuses it at the check.
            if (!str_starts_with($name, 'image') && str_contains($sent['html'], 'https://example.com' . $address) !== \in_array($asset->id, $linked, true)) {
                $wrong[] = $name . ': newsletter';
            }
        }

        self::assertSame([], $wrong);
        // The literal target is among the writings that put out an address, so the property is not true for nothing.
        self::assertGreaterThan(10, $shown);
    }

    /**
     * The editor writes the title of a document as the label of its link. Every ASCII punctuation mark alone, doubled and
     * around a word reads as the title again; the same file holds what the editor's own test expects it to write.
     */
    public function testTheLabelTheEditorWritesReadsAsTheTitle(): void
    {
        $asset = $this->released();

        /** @var list<array{title: string, label: string}> $titles */
        $titles = json_decode((string) file_get_contents(__DIR__ . '/../../../../frontend/libs/core/testing/document-link-titles.json'), true, 512, \JSON_THROW_ON_ERROR);
        $words = static fn (string $html): string => 1 === preg_match('~<a [^>]*>(.*?)</a>~s', $html, $link) ? html_entity_decode(strip_tags($link[1]), \ENT_QUOTES|\ENT_HTML5, 'UTF-8') : '';
        $wrong = [];
        self::assertGreaterThanOrEqual(96, \count($titles));

        foreach ($titles as ['title' => $title, 'label' => $label]) {
            $text = '[' . $label . '](media:' . $asset->id . ')';

            foreach (['page' => $this->service(BlogBody::class)->toSafeHtml($text, 'en'), 'newsletter' => $this->newsletter()->render($text, 'en')['html']] as $reader => $html) {
                // A page leaves a contact out of the words of any link, so none is harvested from it; a mail keeps it.
                if ($words($html) !== ('page' === $reader ? ContentContacts::omit($title) : $title)) {
                    $wrong[] = $reader . ': ' . $title . ' reads as ' . $words($html);
                }
            }
        }

        self::assertSame([], $wrong);
    }

    /** @return list<string> the readers that do not read the notation as its kind says */
    private function read(string $written, string $kind, string $id, string $place, ?string $address): array
    {
        $wrong = [];
        $target = 'media:' . $id . $place;
        $text = str_replace('L', $target, $written);

        // A set is loaded only with released documents, so the loaders are asked before the withdrawal.
        if (null !== $address) {
            array_push($wrong, ...$this->loaded($written, $kind, $id, $place));
        }

        $projected = $this->service(PublicBlocks::class)->project([new Block('a', 'text', 1, [], ['en' => ['body' => $text]])], 'en');
        $pages = [
            'public page of the old model' => $this->service(BlogBody::class)->toSafeHtml($text, 'en'),
            'public page of the new model' => (string) ($projected[0]['fields']['body']['html'] ?? ''),
            'preview'                      => $this->preview()->toSafeHtml($text, 'en'),
        ];

        foreach ($pages as $reader => $html) {
            if (!$this->shows($html, $kind, $target, $address)) {
                $wrong[] = $reader;
            }
        }

        $expected = match (true) {
            'code' === $kind        => [],
            'not in mail' === $kind => ['media_link_invalid'],
            null === $address       => ['document_not_public'],
            default                 => [],
        };

        if ($this->refusals($text) !== $expected) {
            $wrong[] = 'check of the newsletter';
        }

        if ('not in mail' !== $kind) {
            $sent = $this->newsletter()->render($text, 'en');
            $public = null === $address ? null : 'https://example.com' . $address;

            if (!$this->shows($sent['html'], $kind, $target, $public)) {
                $wrong[] = 'newsletter as HTML';
            }
            $plain = 'code' === $kind ? str_contains($sent['text'], $target) && !str_contains($sent['text'], 'https://') : str_contains($sent['text'], 'Archive') && (null === $public ? !str_contains($sent['text'], 'https://') : str_contains($sent['text'], 'Archive (' . $public . ')'));

            if (!$plain) {
                $wrong[] = 'newsletter as plain text';
            }

            if ($this->newsletter()->linkedMedia($text) !== ('code' === $kind ? [] : [$id])) {
                $wrong[] = 'public state of the newsletter';
            }
        }

        if ($this->usages($id, $text) !== ('code' === $kind ? [] : ['content'])) {
            $wrong[] = 'usage scan';
        }

        return $wrong;
    }

    /**
     * The loaders of a content set, for a body of the old model and for the blocks of the new one. A code example keeps
     * the placeholder it was written with.
     *
     * @return list<string>
     */
    private function loaded(string $written, string $kind, string $id, string $place): array
    {
        $wrong = [];
        $source = str_replace('L', '{{document:archive}}' . $place, $written);
        $stored = 'code' === $kind ? $source : $this->outsideCode($written, $place, $id);
        $loader = $this->service(SetDemo::class);
        $set = new \ReflectionClass(DemoSet::class)->newInstanceWithoutConstructor();

        if (new \ReflectionMethod(SetDemo::class, 'placeholders')->invoke($loader, $source, ['archive' => $id]) !== $stored) {
            $wrong[] = 'loader of the old model';
        }
        $blocks = new \ReflectionMethod(SetDemo::class, 'resolve')->invoke($loader, $set, [['type' => 'text', 'shared' => [], 'translations' => ['en' => ['body' => $source]]]], ['archive' => $id], new \DateTimeImmutable());

        if ($blocks[0]['translations']['en']['body'] !== $stored) {
            $wrong[] = 'loader of the new model';
        }

        return $wrong;
    }

    /** What the loaders store for a link: the id; the placeholders in code, in the row with both, stay as written. */
    private function outsideCode(string $written, string $place, string $id): string
    {
        $link = 'media:' . $id . $place;

        if (!str_starts_with($written, '`[Archive]')) {
            return str_replace('L', $link, $written);
        }
        $example = '[Archive]({{document:archive}}' . $place . ')';

        return '`' . $example . '` is written as [Archive](' . $link . ")\n\n```\n" . $example . "\n```";
    }

    private function shows(string $html, string $kind, string $target, ?string $address): bool
    {
        $text = html_entity_decode($html, \ENT_QUOTES|\ENT_HTML5, 'UTF-8');
        preg_match_all('/href="([^"]*)"/', $html, $found);
        $links = array_map(static fn (string $link): string => html_entity_decode($link, \ENT_QUOTES|\ENT_HTML5, 'UTF-8'), $found[1]);

        if ('code' === $kind) {
            return [] === $links && str_contains($text, '](' . $target);
        }

        // Exactly the one link outside code, or none while the document is withdrawn.
        return str_contains($text, 'Archive') && $links === (null === $address ? [] : [$address]);
    }

    /** @return list<string> */
    private function refusals(string $body): array
    {
        try {
            new CampaignImages($this->service(MediaReferences::class), $this->service(MailMarkdownRenderer::class))->assertPublic(['en' => ['subject' => 'S', 'preheader' => '', 'body' => $body]]);
        } catch (Rejected $refused) {
            return array_column($refused->violations, 'code');
        }

        return [];
    }

    /** @return iterable<string, string> every notation of the table, then every way to disguise one character of the target */
    private function writings(string $target): iterable
    {
        foreach (self::NOTATIONS as $name => [$written]) {
            yield $name => str_replace('L', $target, $written);
        }

        yield 'image' => '![Archive](' . $target . ')';
        $named = [':' => '&colon;', '-' => '&hyphen;'];

        foreach (str_split($target) as $at => $character) {
            $forms = ['backslash' => '\\' . $character, 'decimal' => '&#' . \ord($character[0]) . ';', 'hexadecimal' => '&#x' . dechex(\ord($character[0])) . ';'];

            if (isset($named[$character])) {
                $forms['named'] = $named[$character];
            }

            foreach ($forms as $form => $instead) {
                $disguised = substr_replace($target, $instead, $at, 1);

                yield $form . ' at ' . $at => '[Archive](' . $disguised . ')';

                yield 'image, ' . $form . ' at ' . $at => '![Archive](' . $disguised . ')';

                // The literal text elsewhere in the source, as an example: what is read and what is found stay the same.
                yield $form . ' at ' . $at . ' beside an example' => '`' . $target . '` [Archive](' . $disguised . ')';
            }
        }
    }

    private function newsletter(): CampaignRenderer
    {
        return new CampaignRenderer($this->service(MailMarkdownRenderer::class), 'https://example.com', $this->service(MediaReferences::class));
    }

    private function preview(): SanitizingBlogPreview
    {
        $staff = self::createStub(AuthorizationCheckerInterface::class);
        $staff->method('isGranted')->willReturn(true);

        return new SanitizingBlogPreview($this->service(SanitizingBlogBody::class), self::createStub(MediaPreviews::class), $staff);
    }

    /**
     * The scan of the library over one stored block; the database only answers with the candidates its text search finds.
     *
     * @return list<string>
     */
    private function usages(string $id, string $text): array
    {
        $connection = self::createStub(Connection::class);
        $connection->method('getDatabasePlatform')->willReturn(new MariaDBPlatform());
        $connection->method('fetchFirstColumn')->willReturn([]);
        $connection->method('fetchAllAssociative')->willReturnCallback(static fn (string $sql, array $values = []): array => str_starts_with((string) ($values[0] ?? ''), '%media:') && str_contains($sql, 'FROM content_block') ? [['content_id' => 'content', 'data' => json_encode(['body' => $text], \JSON_THROW_ON_ERROR)]] : []);

        return new StoredBlockMediaReferences($connection, $this->service(BlogBody::class))->contentIds($id);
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

    /**
     * @template T of object
     *
     * @param class-string<T> $id
     *
     * @return T
     */
    private function service(string $id): object
    {
        $service = self::getContainer()->get($id);
        self::assertInstanceOf($id, $service);

        return $service;
    }

    private function entities(): EntityManagerInterface
    {
        return $this->service(EntityManagerInterface::class);
    }
}
