<?php

declare(strict_types=1);

namespace App\Tests\Unit\Fixtures;

use App\Core\Blog\Domain\BlogContent;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** The starter and agency demos must ship real text in every supported language (#1519). */
#[Group('critical')]
final class DemoSetSevenLanguagesTest extends TestCase
{
    private const array COMPARE_WITH_ENGLISH = ['fr', 'es', 'it', 'nl', 'pl'];
    private const array INFORMAL_ADDRESS = [
        'it' => '/\b(ti|tuo|tua|tuoi|tue)\b|\b(Lavora con noi|Conosci|Scopri|Contatta)\b/iu',
        'es' => '/\b(tú|tu|tus|te)\b/iu',
        'nl' => '/\b(je|jij|jouw|jullie)\b/iu',
        'fr' => '/\b(tu|ton|ta|tes|toi)\b/iu',
        'pl' => '/\b(ty|twój|twoja|twoje|twoi)\b/iu',
    ];

    // Only these contextual phrases are exempt, so other markers in the same text still fail.
    private const array REGISTER_EXCEPTIONS = [
        // "Chi lavora con noi" means "those who work with us", not an imperative addressed to the reader.
        'content/karriere.it.md.body' => ['it' => ['chi lavora con noi']],
        // A visitor may address the agency informally in their own contact request.
        'activity.json.contacts[5].message' => ['nl' => ['Goedemiddag, kunnen jullie een planning maken voor onze fictieve website? We willen in het voorjaar starten.']],
    ];

    // These established technical terms legitimately keep their English spelling in these languages only.
    private const array SHARED_TERMS = [
        'set.json.terms.tags.seo'         => ['SEO', ['fr', 'es', 'it', 'nl', 'pl']],
        'set.json.terms.tags.performance' => ['Performance', ['fr']],
        'set.json.terms.tags.hosting'     => ['Hosting', ['it', 'nl', 'pl']],
        'set.json.terms.tags.relaunch'    => ['Relaunch', ['pl']],
        'set.json.terms.tags.checklist'   => ['Checklist', ['it', 'nl']],
    ];
    private string $root = __DIR__ . '/../../../../fixtures/demo/web-agency/';

    /** @var list<string> */
    private array $problems = [];

    /** @return iterable<string,array{string}> */
    public static function sets(): iterable
    {
        yield 'web-agency' => ['web-agency'];

        if (!is_file(__DIR__ . '/../../../../.starter.lock')) {
            yield 'starter' => ['starter'];
        }
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('sets')]
    public function testContentFilesAndSlugsInAllSevenLanguages(string $name): void
    {
        $this->root = __DIR__ . '/../../../../fixtures/demo/' . $name . '/';

        if ('starter' === $name) {
            $this->checkMaps();
        }
        $this->checkContent($name);
        $this->assertNoProblems();
    }

    public function testLocalizedMapsAndBlockTextsInAllSevenLanguages(): void
    {
        $this->checkMaps();
        $this->checkAgencyActivity();
        $this->assertNoProblems();
    }

    public function testPublicCopyLinksToTheContactFormWithoutPlainContactDetails(): void
    {
        foreach ($this->json('set.json')['contents'] as $content) {
            self::assertIsArray($content);
            self::assertIsString($content['id']);
            $id = $content['id'];
            $blocksFile = 'content/' . $id . '.blocks.json';
            $blocks = is_file($this->root . $blocksFile) ? $this->json($blocksFile) : [];

            foreach (BlogContent::LOCALES as $locale) {
                $file = 'content/' . $id . '.' . $locale . '.md';
                $copy = $this->read($file);

                foreach ($blocks as $block) {
                    self::assertIsArray($block);
                    self::assertIsArray($block['translations'][$locale]);

                    foreach ($this->leaves($block['translations'][$locale]) as $text) {
                        self::assertIsString($text);
                        $copy .= "\n" . $text;
                    }
                }
                $slug = ['de' => 'kontakt', 'pl' => 'kontakt', 'es' => 'contacto', 'it' => 'contatti'][$locale] ?? 'contact';
                self::assertMatchesRegularExpression('/\[[^\]\r\n]+\]\(' . preg_quote('/' . $locale . '/' . $slug, '/') . '\)/', $copy, $file);
                self::assertDoesNotMatchRegularExpression('/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}|\+\d[\d ()-]{6,}\d/i', $copy, $file . ': use the contact form instead of plain contact details.');
            }
        }
    }

    private function checkContent(string $name): void
    {
        $set = $this->json('set.json');
        self::assertIsArray($set['contents'] ?? null, 'set.json.contents');
        self::assertNotEmpty($set['contents'], 'set.json.contents');
        $slugs = [];

        foreach ($set['contents'] as $content) {
            self::assertIsArray($content, 'set.json.contents entry');
            self::assertIsString($content['id'] ?? null, 'set.json.contents[].id');
            $id = $content['id'];
            $texts = [];
            $image = null;

            if ('starter' === $name) {
                self::assertIsString($content['image'] ?? null);
                $image = $this->json('media/' . $content['image'] . '.jpg.json');
            }

            foreach (BlogContent::LOCALES as $locale) {
                $file = 'content/' . $id . '.' . $locale . '.md';

                if (!is_file($this->root . $file)) {
                    $this->problems[] = $file . ' [' . $locale . ']: missing content file';

                    continue;
                }
                $source = $this->read($file);
                $matchCount = preg_match('/\A---\R(.*?)\R---\R(.*)\z/s', $source, $matches);
                self::assertSame(1, $matchCount, $file . ' [' . $locale . ']: front matter');
                [, $frontMatter, $body] = $matches;
                $meta = json_decode($frontMatter, true, 512, \JSON_THROW_ON_ERROR);
                self::assertIsArray($meta, $file . ' [' . $locale . ']: front matter');

                if (null !== $image) {
                    self::assertSame($image['metadata']['alt'][$locale], $meta['imageAlt'] ?? null, $file);
                }
                $this->checkRegister($meta, $file, $locale);
                $this->checkRegister($body, $file . '.body', $locale);
                $texts[$locale] = [];

                foreach (['title', 'excerpt', 'imageAlt', 'body', 'slug'] as $field) {
                    $value = 'body' === $field ? $body : ($meta[$field] ?? null);

                    // Block-backed pages intentionally store their body in translations, checked below.
                    if ('body' === $field && \is_string($value) && '' === trim($value) && is_file($this->root . 'content/' . $id . '.blocks.json')) {
                        continue;
                    }

                    if (!\is_string($value) || '' === $this->normalize($value)) {
                        $this->problems[] = $file . '.' . $field . ' [' . $locale . ']: expected non-empty string';

                        continue;
                    }
                    $texts[$locale][$field] = $value;

                    if ('slug' !== $field) {
                        continue;
                    }

                    if (1 !== preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/D', $value)) {
                        $this->problems[] = $file . '.slug [' . $locale . ']: invalid slug ' . $value;
                    }

                    if (isset($slugs[$locale][$value])) {
                        $this->problems[] = $file . '.slug [' . $locale . ']: duplicates ' . $slugs[$locale][$value];
                    }
                    $slugs[$locale][$value] = $file;
                }
            }

            foreach (self::COMPARE_WITH_ENGLISH as $locale) {
                foreach (['title', 'excerpt', 'imageAlt', 'body'] as $field) {
                    if (isset($texts[$locale][$field], $texts['en'][$field])) {
                        $this->compare($texts[$locale][$field], $texts['en'][$field], 'content/' . $id . '.' . $locale . '.md.' . $field, $locale);
                    }
                }
            }
        }
    }

    private function checkMaps(): void
    {
        $set = $this->json('set.json');
        $this->walk($set, 'set.json');
        self::assertIsArray($set['terms'] ?? null, 'set.json.terms');

        foreach ($set['terms'] as $kind => $terms) {
            self::assertIsArray($terms, 'set.json.terms.' . $kind);

            foreach ($terms as $key => $names) {
                $where = 'set.json.terms.' . $kind . '.' . $key;
                self::assertIsArray($names, $where);
                $map = [];

                foreach (BlogContent::LOCALES as $index => $locale) {
                    $map[$locale] = $names[$index] ?? null;
                }

                if (!array_is_list($names) || \count($names) !== \count(BlogContent::LOCALES)) {
                    $this->problems[] = $where . ' [' . implode(', ', BlogContent::LOCALES) . ']: expected seven names in LOCALES order';
                }
                $this->localized($map, $where);
            }
        }

        foreach ($this->files('media/*.jpg.json') as $file) {
            $media = $this->json($file);
            self::assertIsArray($media['metadata'] ?? null, $file . '.metadata');

            foreach (['title', 'alt', 'caption'] as $field) {
                $this->localized($media['metadata'][$field] ?? null, $file . '.metadata.' . $field);
            }
        }
    }

    private function checkAgencyActivity(): void
    {
        $activity = $this->json('activity.json');
        self::assertIsArray($activity['lists'] ?? null, 'activity.json.lists');

        foreach ($activity['lists'] as $index => $list) {
            self::assertIsArray($list, 'activity.json.lists[' . $index . ']');
            $this->localized($list['names'] ?? null, 'activity.json.lists[' . $index . '].names');
            unset($list['names']);
            $this->walk($list, 'activity.json.lists[' . $index . ']');
        }
        unset($activity['lists']);
        $this->walk($activity, 'activity.json');

        foreach ($this->json('campaigns.json') as $index => $campaign) {
            self::assertIsArray($campaign, 'campaigns.json[' . $index . ']');
            $where = 'campaigns.json[' . $index . '].content';
            $this->localized($campaign['content'] ?? null, $where, structured: true, required: ['subject', 'preheader', 'body']);
            unset($campaign['content']);
            $this->walk($campaign, 'campaigns.json[' . $index . ']');
        }

        foreach ($this->files('content/*.blocks.json') as $file) {
            foreach ($this->json($file) as $index => $block) {
                self::assertIsArray($block, $file . '[' . $index . ']');
                $this->walk($block, $file . '[' . $index . ']');
            }
        }
    }

    /** @param array<array-key, mixed> $node */
    private function walk(array $node, string $where): void
    {
        if (isset($node['locale']) && \is_string($node['locale'])) {
            $this->checkRegister($node, $where, $node['locale']);
        }

        if (isset($node['type']) && (str_starts_with($where, 'set.json.header[') || str_starts_with($where, 'set.json.footer['))) {
            $this->localized($node['labels'] ?? null, $where . '.labels');
            unset($node['labels']);
        }

        // A locale-keyed object is a map even when its values are missing or malformed.
        if ([] !== array_intersect(array_keys($node), BlogContent::LOCALES)) {
            $this->localized($node, $where);

            return;
        }

        foreach ($node as $key => $value) {
            $path = $where . (\is_int($key) ? '[' . $key . ']' : '.' . $key);

            if ('translations' === $key) {
                $omitted = $node['omittedIn'] ?? [];
                self::assertIsArray($omitted, $where . '.omittedIn');
                $this->localized($value, $path, array_values(array_diff(BlogContent::LOCALES, $omitted)), structured: true);
            } elseif (\in_array($key, ['labels', 'names', 'slugs'], true)) {
                $this->localized($value, $path);
            } elseif (\is_array($value)) {
                $this->walk($value, $path);
            }
        }
    }

    /**
     * @param list<string> $expected
     * @param list<string> $required
     */
    private function localized(mixed $map, string $where, array $expected = BlogContent::LOCALES, bool $structured = false, array $required = []): void
    {
        if (!\is_array($map)) {
            $this->problems[] = $where . ' [' . implode(', ', $expected) . ']: missing localized map';

            return;
        }

        foreach (array_diff(array_keys($map), BlogContent::LOCALES) as $locale) {
            $this->problems[] = $where . ' [' . $locale . ']: unexpected language';
        }
        $texts = [];
        $fields = array_fill_keys($required, true);

        foreach ($expected as $locale) {
            if (!array_key_exists($locale, $map)) {
                $this->problems[] = $where . ' [' . $locale . ']: missing language';

                continue;
            }

            if ($structured && !\is_array($map[$locale])) {
                $this->problems[] = $where . ' [' . $locale . ']: expected translated fields';

                continue;
            }
            $this->checkRegister($map[$locale], $where, $locale);
            $texts[$locale] = $structured ? $this->leaves($map[$locale]) : ['' => $map[$locale]];
            $fields += array_fill_keys(array_keys($texts[$locale]), true);
        }

        foreach ($texts as $locale => $values) {
            foreach (array_keys($fields) as $field) {
                $path = $where . ('' === $field ? '' : '.' . $field);
                $value = $values[$field] ?? null;

                if (!\is_string($value) || '' === $this->normalize($value)) {
                    $this->problems[] = $path . ' [' . $locale . ']: expected non-empty string';

                    continue;
                }
                $english = $texts['en'][$field] ?? null;

                if (\is_string($english)) {
                    $this->compare($value, $english, $path, $locale);
                }
            }
        }
    }

    private function checkRegister(mixed $value, string $where, string $locale): void
    {
        $pattern = self::INFORMAL_ADDRESS[$locale] ?? null;

        if (null === $pattern) {
            return;
        }

        foreach ($this->leaves($value) as $field => $text) {
            if (!\is_string($text)) {
                continue;
            }
            $path = $where . ('' === $field ? '' : '.' . $field);
            $text = str_replace(self::REGISTER_EXCEPTIONS[$path][$locale] ?? [], '', $text);

            if (preg_match_all($pattern, $text, $matches) > 0) {
                $this->problems[] = $path . ' [' . $locale . ']: informal address: ' . implode(', ', array_unique($matches[0]));
            }
        }
    }

    /** @return array<string, mixed> */
    private function leaves(mixed $value, string $path = ''): array
    {
        if (!\is_array($value) || [] === $value) {
            return [$path => $value];
        }
        $leaves = [];

        foreach ($value as $key => $child) {
            $leaves += $this->leaves($child, '' === $path ? (string) $key : $path . '.' . $key);
        }

        return $leaves;
    }

    private function compare(string $value, string $english, string $where, string $locale): void
    {
        if (!\in_array($locale, self::COMPARE_WITH_ENGLISH, true) || $this->normalize($value) !== $this->normalize($english)) {
            return;
        }

        // Only the photo of a card names the same picture in every language; every text is compared.
        if (1 === preg_match('/\.blocks\.json\[\d+\]\.translations\.cards\.\d+\.photo\z/', $where)
            && 1 === preg_match('/\A\{\{media:[a-z0-9-]+\}\}\z/', $value)) {
            return;
        }
        $exception = self::SHARED_TERMS[$where] ?? null;

        if (null !== $exception && $this->normalize($value) === $exception[0] && \in_array($locale, $exception[1], true)) {
            return;
        }
        $this->problems[] = $where . ' [' . $locale . ']: unchanged English text';
    }

    private function normalize(string $value): string
    {
        return trim((string) preg_replace('/\s+/u', ' ', $value));
    }

    /** @return array<array-key, mixed> */
    private function json(string $file): array
    {
        $data = json_decode($this->read($file), true, 512, \JSON_THROW_ON_ERROR);
        self::assertIsArray($data, $file);

        return $data;
    }

    private function read(string $file): string
    {
        self::assertFileExists($this->root . $file, $file);
        $source = file_get_contents($this->root . $file);
        self::assertIsString($source, $file);

        return $source;
    }

    /** @return list<string> */
    private function files(string $pattern): array
    {
        $files = glob($this->root . $pattern);
        self::assertNotFalse($files, $pattern);
        self::assertNotEmpty($files, $pattern);

        return array_map(fn (string $file): string => substr($file, \strlen($this->root)), $files);
    }

    private function assertNoProblems(): void
    {
        self::assertCount(0, $this->problems, implode("\n", $this->problems));
    }
}
