<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Blog\Domain\BlogContent;
use App\Core\Content\Application\Blocks\BlockCatalog;
use App\Core\Content\Domain\BlockFieldKind;
use App\Core\Media\Application\MediaPublicName;
use App\Core\Media\Domain\MediaAddress;
use App\Core\Shared\Application\SetData;
use App\Core\Shared\Application\SetJson;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Domain\OperatorValidation;
use Symfony\Component\Uid\Uuid;

/**
 * A demo set is data, never code (#941): fixtures/demo/<set>/ (starter) or fixtures/project/<set>/ (build-out): set.json (contents and the header and footer structure),
 * content/<id>.<locale>.md (a JSON front matter line with title, slug, excerpt and imageAlt, then the Markdown body, which may be empty on a page with blocks),
 * content/<id>.blocks.json (optional page blocks, also post blocks under v4, translated through `translations` and `omittedIn`) and
 * media/<id>.webp|jpg (the image of a content). Every record the loader creates gets an ID derived from the set name,
 * so a later run finds exactly its own records and nothing else.
 *
 * @phpstan-type Text array{title: string, seoTitle: ?string, slug: string, excerpt: string, imageAlt: string, body: string, eyebrow?: string, teaserCaption?: string}
 * `folder` of a content is a media library path such as Leistungen/Hosting.
 * @phpstan-type Content array{
 *     id: string,
 *     kind: string,
 *     status: string,
 *     daysAgo: int,
 *     publishedAt: ?\DateTimeImmutable,
 *     image: ?string,
 *     folder: ?string,
 *     listing: string,
 *     categories: list<string>,
 *     tags: list<string>,
 *     visibleFromDays: ?int,
 *     visibleUntilDays: ?int,
 * }
 * `listing` of a post is its membership section: `news` (default), `blog` or an explicit listing-node `section`.
 * `terms` are categories and tags: kind → key → locale → name; legacy name lists use the format's language order.
 * @phpstan-type Terms array{
 *     categories: array<string, array<string, string>>,
 *     tags: array<string, array<string, string>>,
 * }
 *
 * @phpstan-import-type Activity from DemoActivityData
 * @phpstan-import-type Archive from DemoArchives
 */
final readonly class DemoSet
{
    /** `demo` always means the blog demo (`app:fixtures demo`); no data set may use it. */
    public const string RESERVED = 'demo';

    /** The system routes a `builtin` node may name: the contact page, the legal pages and `home` (the localized site root); their addresses follow the language. */
    public const array SYSTEM_ROUTES = ['contact', 'legal-notice', 'privacy', 'terms', 'home'];
    private const string UUID_NAMESPACE = 'b3a6f0de-5c1e-5a3f-9d3b-6c1f2a0e7d41';

    /**
     * @param list<Content>                                                     $contents
     * @param list<array<string, mixed>>                                        $header
     * @param list<array<string, mixed>>                                        $footer
     * @param array<string, array<string, Text>>                                $texts      content ID → locale → text
     * @param array<string, string>                                             $images     content ID → image file
     * @param array<string, mixed>|null                                         $operator   complete operator record; null when absent
     * @param array<string, array{file: string, folder: ?string, key: ?string}> $gallery    media name → file, library folder and optional declared media key of the gallery images
     * @param ?string                                                           $home       content ID of the start page that /<language> shows
     * @param list<string>                                                      $hide       seeded header entries the set hides: `home`, `blog`
     * @param bool                                                              $clearsHome `"home": null` in the set: an overwrite clears the designated start page (#1181)
     * @param array<string, list<array<array-key, mixed>>>                      $blocks     page content ID → blocks of content/<id>.blocks.json in the stored block shape (#1268)
     * @param array<string, SetData>                                            $parts
     * @param Terms                                                             $terms
     * @param Activity                                                          $activity
     * @param array<string, Archive>                                            $archives
     */
    private function __construct(
        public string $name,
        public string $receipt,
        public array $contents,
        public array $header,
        public array $footer,
        public array $texts,
        public array $images,
        public ?array $operator = null,
        public ?string $home = null,
        public array $hide = [],
        public array $gallery = [],
        public bool $clearsHome = false,
        public array $blocks = [],
        public array $parts = [],
        public array $terms = ['categories' => [], 'tags' => []],
        public array $activity = ['contacts' => [], 'mails' => []],
        public array $archives = [],
        public ?DemoSetSettings $settings = null,
        public bool $noActivity = false,
    ) {
    }

    /**
     * Images and archive documents the loader imports. Archives carry an empty file path until their temporary import.
     * Content image alt texts remain the fallback for languages without sidecar metadata.
     *
     * `fileName` is the name in the public address when the set gives one (#2596); without it the loader sends the name of the rule.
     *
     * @return list<array{id: string, file: string, folder: ?string, alt: array<string, string>, title: array<string, string>, caption: array<string, string>, fileName: ?string}>
     */
    public function mediaItems(): array
    {
        $items = [];

        foreach ($this->contents as $content) {
            if (isset($this->images[$content['id']])) {
                $items[] = ['id' => $content['id'], 'file' => $this->images[$content['id']], 'folder' => $content['folder']] + $this->mediaMetadata($this->images[$content['id']], array_map(static fn (array $text): string => $text['imageAlt'], $this->texts[$content['id']]));
            }
        }

        foreach ($this->gallery as $name => $image) {
            $items[] = ['id' => $name, 'file' => $image['file'], 'folder' => $image['folder']] + $this->mediaMetadata($image['file']);
        }

        foreach ($this->archives as $name => $archive) {
            $items[] = ['id' => $name, 'file' => '', 'folder' => 'Developer examples', 'alt' => [], 'title' => $archive['titles'], 'caption' => [], 'fileName' => $archive['fileName']];
        }

        return $items;
    }

    public static function exists(string $root, string $name): bool
    {
        // The QA volume derives its ids from its own name in the same way: a set of that name would take its records for its own.
        return !\in_array($name, [self::RESERVED, QaVolumePlan::OWNER], true) && 1 === preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/D', $name) && is_file($root . '/' . $name . '/set.json');
    }

    public static function read(string $root, string $name, bool $noActivity = false): self
    {
        if (!self::exists($root, $name)) {
            throw new \InvalidArgumentException('Unknown demo set.');
        }
        $directory = $root . '/' . $name;
        $manifest = (string) file_get_contents($directory . '/set.json');
        $data = self::manifest($manifest);

        if (($data['name'] ?? null) !== $name || !\is_string($data['receipt'] ?? null) || 1 !== preg_match('/^(?:demo|project)-[a-z0-9-]{1,60}$/D', $data['receipt'])) {
            throw new \InvalidArgumentException('The demo set manifest is invalid.');
        }
        $settings = DemoSetSettings::read($name, $manifest);
        $contents = $texts = $images = $seen = $blocks = $rawBlocks = [];

        foreach ($data['contents'] ?? [] as $row) {
            $id = $row['id'] ?? null;

            $validId = \is_string($id) && 1 === preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/D', $id) && !isset($seen[$id]);
            $validKind = \in_array($row['kind'] ?? null, ['page', 'post'], true);
            $validStatus = \in_array($row['status'] ?? null, ['published', 'draft'], true);

            if (!$validId || !$validKind || !$validStatus) {
                throw new \InvalidArgumentException('Invalid demo content entry.');
            }
            $seen[$id] = true;
            $image = $row['image'] ?? null;
            $folder = $row['folder'] ?? null;

            if (null !== $folder && (!\is_string($folder) || 1 !== preg_match('~^[^/\p{Cc}]{1,100}(?:/[^/\p{Cc}]{1,100}){0,3}$~u', $folder))) {
                throw new \InvalidArgumentException('Invalid media folder of a demo content.');
            }
            $listing = $row['listing'] ?? 'news';

            if (!\is_string($listing) || 1 !== preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/D', $listing)) {
                throw new \InvalidArgumentException('Invalid listing section of a demo content.');
            }
            $contents[] = [
                'id'         => $id,
                'kind'       => $row['kind'],
                'status'     => $row['status'],
                'image'      => \is_string($image) ? $image : null,
                'folder'     => $folder,
                'listing'    => $listing,
                'categories' => self::keys($row['categories'] ?? []),
                'tags'       => self::keys($row['tags'] ?? []),
            ] + DemoPublication::read($row) + DemoVisibilityPeriod::offsets($row);
            $texts[$id] = self::texts($directory, $id);
            $own = self::blocks($directory, $id, array_keys($texts[$id]));

            if ([] !== $own['blocks']) {
                $blocks[$id] = $own['blocks'];
                $rawBlocks[$id] = $own['raw'];
            }

            foreach ($texts[$id] as $locale => $text) {
                if ('' === $text['body'] && !isset($blocks[$id])) {
                    throw new \InvalidArgumentException('The demo text ' . $id . '.' . $locale . ' has no body and no blocks.');
                }
            }

            if (\is_string($image)) {
                $images[$id] = self::mediaFile($directory, $image, 'image of the demo content ' . $id);
            }
        }

        $locales = array_values(array_filter(
            BlogContent::LOCALES,
            static fn (string $locale): bool => array_any($texts, static fn (array $text): bool => isset($text[$locale])),
        ));
        $terms = DemoTerms::read($data['terms'] ?? [], $locales);

        foreach ($contents as $content) {
            if ([] !== array_diff($content['categories'], array_keys($terms['categories'])) || [] !== array_diff($content['tags'], array_keys($terms['tags']))) {
                throw new \InvalidArgumentException('The demo content ' . $content['id'] . ' names an unknown category or tag.');
            }
        }
        $home = $data['home'] ?? null;

        if (null !== $home && !isset($texts[$home])) {
            throw new \InvalidArgumentException('The home content of the demo set is unknown.');
        }

        if (null !== $home && null === array_find($contents, static fn (array $content): bool => $content['id'] === $home && 'page' === $content['kind'] && 'published' === $content['status'])) {
            throw new \InvalidArgumentException('The home content of the demo set must be a published page.');
        }
        $gallery = [];

        foreach ($data['gallery'] ?? [] as $row) {
            $imageName = $row['id'] ?? null;
            $folder = $row['folder'] ?? null;

            if (!\is_string($imageName) || 1 !== preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/D', $imageName) || isset($seen[$imageName]) || isset($gallery[$imageName]) || (null !== $folder && (!\is_string($folder) || 1 !== preg_match('~^[^/\p{Cc}]{1,100}(?:/[^/\p{Cc}]{1,100}){0,3}$~u', $folder)))) {
                throw new \InvalidArgumentException('Invalid demo gallery image.');
            }
            $key = $row['key'] ?? null;

            if (null !== $key && (!\is_string($key) || 1 !== preg_match('/^[a-z0-9][a-z0-9_-]{0,99}$/D', $key))) {
                throw new \InvalidArgumentException('Invalid media key of the demo gallery image.');
            }
            $gallery[$imageName] = ['file' => self::mediaFile($directory, $imageName, 'gallery image ' . $imageName), 'folder' => $folder, 'key' => $key];
        }
        self::assertStructure($data['header'] ?? [], 'header');
        self::assertStructure($data['footer'] ?? [], 'footer');

        if (null !== $home && !self::places($home, [...(array) ($data['header'] ?? []), ...(array) ($data['footer'] ?? [])])) {
            throw new \InvalidArgumentException('The home content of the demo set must be placed in the header or footer: a Page exists only where the structure places it.');
        }
        $archives = DemoArchives::read($directory, $data['archives'] ?? []);

        if ([] !== array_intersect(array_keys($archives), [...array_keys($images), ...array_keys($gallery)])) {
            throw new \InvalidArgumentException('A demo archive must have a unique media name.');
        }
        $known = [...array_keys($images), ...array_keys($gallery)];

        foreach ($texts as $id => $byLocale) {
            foreach ($byLocale as $locale => $text) {
                self::assertPlaceholders($text['body'], $known, $id . '.' . $locale);
                $documents = str_replace('{{document:', '{{media:', (string) preg_replace('/\{\{media:[^}]+\}\}/', '', $text['body']));
                self::assertPlaceholders($documents, array_keys($archives), $id . '.' . $locale);
            }
        }

        foreach ($rawBlocks as $id => $raw) {
            self::assertPlaceholders($raw, $known, $id . '.blocks');
            self::assertPagePlaceholders($raw, array_map(strval(...), array_keys($texts)), $id . '.blocks');
        }
        $hide = array_values(array_intersect(['home', 'blog'], (array) ($data['hideSeeded'] ?? [])));

        $activity = DemoActivityData::read($directory);
        $parts = [];

        foreach (ContentSetSections::declarations() as $key => $class) {
            $parts[$key] = $class::read($directory, $name, $data['receipt'], BlogContent::LOCALES);
        }

        return new self(
            $name,
            $data['receipt'],
            $contents,
            array_values($data['header'] ?? []),
            array_values($data['footer'] ?? []),
            $texts,
            $images,
            DemoSetOperator::read($name, $manifest),
            $home,
            $hide,
            $gallery,
            \array_key_exists('home', $data) && null === $data['home'],
            $blocks,
            $parts,
            $terms,
            $activity,
            $archives,
            $settings,
            $noActivity,
        );
    }

    /** Languages with text for this content, in the set format's language order.
     * @return list<string> */
    public function locales(string $contentId): array
    {
        return array_values(array_filter(BlogContent::LOCALES, fn (string $locale): bool => isset($this->texts[$contentId][$locale])));
    }

    /** @return list<Content> */
    public function posts(string $section, \DateTimeImmutable $now): array
    {
        $posts = array_values(array_filter(
            $this->contents,
            static fn (array $row): bool => 'post' === $row['kind'] && $section === $row['listing'],
        ));
        usort($posts, static fn (array $a, array $b): int => DemoPublication::date($b, $now) <=> DemoPublication::date($a, $now));

        return $posts;
    }

    /** @return list<Content> */
    public function existingBlogPosts(\DateTimeImmutable $now): array
    {
        if (self::hasBlogSection($this->header)) {
            return [];
        }

        return array_values(array_filter($this->posts(ModuleRegistry::BLOG, $now), fn (array $row): bool => !self::places($row['id'], [...$this->header, ...$this->footer])));
    }

    /** A stable ID per set, kind and key (UUID version 5). */
    public function uuid(string $kind, string $key): string
    {
        return Uuid::v5(Uuid::fromString(self::UUID_NAMESPACE), $this->name . ':' . $kind . ':' . $key)->toRfc4122();
    }

    /** The declared media key a gallery image carries, or null for the generated `demo-<set>-<id>` key. */
    public function declaredKey(string $contentId): ?string
    {
        return $this->gallery[$contentId]['key'] ?? null;
    }

    public function mediaKey(string $contentId): string
    {
        // a gallery image of a build-out set may carry the declared media key itself (`bx-picture key="..."`)
        return $this->gallery[$contentId]['key'] ?? 'demo-' . $this->name . '-' . $contentId;
    }

    /**
     * The name a set gives a medium in its public address: a name the media library accepts, or nothing. The library
     * also refuses a name with what the website masks (a telephone number), and it does so when the name is stored;
     * asked here, such a set stops before anything is changed.
     */
    public static function fileName(mixed $name): ?string
    {
        if (null !== $name && (!\is_string($name) || !MediaAddress::validName($name))) {
            throw new \InvalidArgumentException('A demo media file name has lower case letters, digits and single hyphens, at most 80 characters.');
        }

        if (null !== $name && MediaPublicName::holdsContact($name)) {
            throw new \InvalidArgumentException('A demo media file name must not contain an e-mail address or a telephone number.');
        }

        return $name;
    }

    /** The editor treats empty strings and empty lists as absent. Imports must distinguish them. */
    public function assertBlockTypes(BlockCatalog $catalog): void
    {
        foreach ($this->blocks as $id => $blocks) {
            foreach ($blocks as $i => $block) {
                $fields = $catalog->get($block['type'] ?? '')?->fields() ?? [];
                $groups = ['shared' => $block['shared'] ?? []];

                foreach ($block['translations'] ?? [] as $locale => $values) {
                    $groups['translations.' . $locale] = $values;
                }

                foreach ($groups as $group => $values) {
                    foreach ($fields as $field) {
                        if (isset($values[$field->name]) && (BlockFieldKind::Items === $field->kind) !== \is_array($values[$field->name])) {
                            throw new \InvalidArgumentException('Invalid ' . $id . '.blocks.json[' . $i . '].' . $group . '.' . $field->name . ': wrong block field type.');
                        }
                    }
                }
            }
        }
    }

    /** @return array<array-key, mixed> */
    private static function manifest(string $raw): array
    {
        $root = SetJson::object(SetJson::decode($raw, 'set.json', 32), 'set.json');
        SetJson::fields($root, 'set.json', [
            'name'     => 'string', 'receipt' => 'string', 'home' => '?string', 'hideSeeded' => 'strings', 'terms' => 'object',
            'operator' => 'delegated', 'settings' => 'delegated', 'contents' => 'delegated', 'gallery' => 'delegated',
            'archives' => 'delegated', 'header' => 'delegated', 'footer' => 'delegated',
        ]);

        if (($root->operator ?? null) instanceof \stdClass) {
            SetJson::fields($root->operator, 'set.json.operator', array_fill_keys(OperatorValidation::RECIPIENTS, 'strings'), rejectUnknown: false);

            if (property_exists($root->operator, 'representatives')) {
                SetJson::rows($root->operator->representatives, 'set.json.operator.representatives', OperatorValidation::MAX_ENTRIES);
            }
        }

        if (isset($root->terms)) {
            SetJson::fields($root->terms, 'set.json.terms', ['categories' => 'object', 'tags' => 'object']);

            foreach (['categories', 'tags'] as $kind) {
                foreach ($root->terms->{$kind} ?? [] as $names) {
                    if ($names instanceof \stdClass && !array_is_list(get_object_vars($names))) {
                        continue;
                    }

                    if (!\is_array($names)) {
                        throw new \InvalidArgumentException('Invalid set.json.terms.' . $kind . ': expected language names or a list.');
                    }
                }
            }
        }

        foreach (['contents', 'gallery', 'archives', 'header', 'footer'] as $field) {
            if (!property_exists($root, $field)) {
                continue;
            }
            $where = 'set.json.' . $field;
            $entries = SetJson::rows($root->{$field}, $where);

            if ('header' === $field || 'footer' === $field) {
                self::navigation($entries, $where);

                continue;
            }

            foreach ($entries as $i => $entry) {
                $types = match ($field) {
                    'contents' => [
                        'kind'            => 'string', 'status' => 'string', 'daysAgo' => 'int', 'publishedAt' => '?string',
                        'image'           => '?string', 'folder' => '?string', 'listing' => 'string', 'categories' => 'strings', 'tags' => 'strings',
                        'visibleFromDays' => '?int', 'visibleUntilDays' => '?int',
                    ],
                    'gallery'  => ['folder' => '?string', 'key' => '?string'],
                    'archives' => ['titles' => 'translations', 'fileName' => '?string'],
                };
                SetJson::fields($entry, $where . '[' . $i . ']', ['id' => 'string'] + $types);
            }
        }

        return SetJson::record($root);
    }

    /** @param list<\stdClass> $nodes */
    private static function navigation(array $nodes, string $where): void
    {
        foreach ($nodes as $i => $node) {
            $path = $where . '[' . $i . ']';
            SetJson::fields($node, $path, [
                'id'       => 'string', 'type' => 'string', 'listing' => 'string', 'section' => 'string', 'content' => 'string',
                'labels'   => 'translations', 'slugs' => 'translations', 'value' => 'string', 'newTab' => 'bool',
                'visible'  => 'bool', 'children' => 'delegated', 'excerpt' => 'translations', 'eyebrow' => 'translations',
                'seoTitle' => 'translations', 'metaDescription' => 'translations',
            ]);

            if (property_exists($node, 'children')) {
                self::navigation(SetJson::rows($node->children, $path . '.children'), $path . '.children');
            }
        }
    }

    /** @param array<mixed> $nodes */
    private static function hasBlogSection(array $nodes): bool
    {
        return array_any($nodes, fn ($node): bool => ('listing' === $node['type'] && ModuleRegistry::BLOG === ($node['section'] ?? $node['listing'] ?? 'news')) || self::hasBlogSection($node['children'] ?? []));
    }

    /**
     * @param array<string, string> $alt
     *
     * @return array{alt: array<string, string>, title: array<string, string>, caption: array<string, string>, fileName: ?string}
     */
    private function mediaMetadata(string $file, array $alt = []): array
    {
        $sidecar = $file . '.json';

        if (is_link($sidecar)) {
            throw new \InvalidArgumentException('A demo media sidecar must not be a symbolic link.');
        }
        $fileName = basename($sidecar);
        $root = is_file($sidecar) ? SetJson::object(SetJson::decode((string) file_get_contents($sidecar), $fileName), $fileName) : new \stdClass();
        SetJson::fields($root, $fileName, ['metadata' => 'object'], rejectUnknown: false);

        if (isset($root->metadata)) {
            SetJson::fields($root->metadata, $fileName . '.metadata', ['alt' => 'translations', 'caption' => 'translations', 'title' => 'translations', 'fileName' => '?string']);
        }
        $data = SetJson::record($root);
        $metadata = ['alt' => $alt, 'title' => [], 'caption' => [], 'fileName' => self::fileName($data['metadata']['fileName'] ?? null)];

        foreach (['alt', 'title', 'caption'] as $field) {
            $values = $data['metadata'][$field] ?? [];

            if (!\is_array($values)) {
                throw new \InvalidArgumentException('Invalid demo media translations.');
            }

            foreach ($values as $locale => $value) {
                if (!\in_array($locale, BlogContent::LOCALES, true) || !\is_string($value) || !mb_check_encoding($value, 'UTF-8') || '' === trim($value) || mb_strlen($value) > 500 || 1 === preg_match('/[\x00-\x1f\x7f]/', $value)) {
                    throw new \InvalidArgumentException('Invalid demo media translation.');
                }
                $metadata[$field][$locale] = $value;
            }
        }

        return $metadata;
    }

    /**
     * @return list<string>
     */
    private static function keys(mixed $keys): array
    {
        if (!\is_array($keys) || !array_is_list($keys) || \count($keys) > 20 || \count($keys) !== \count(array_unique($keys))) {
            throw new \InvalidArgumentException('Invalid category or tag keys of a demo content.');
        }

        foreach ($keys as $key) {
            if (!\is_string($key) || 1 !== preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/D', $key)) {
                throw new \InvalidArgumentException('Invalid category or tag key of a demo content.');
            }
        }

        return $keys;
    }

    /**
     * The one way a set names a media file: a plain name (lower-case letters, digits, hyphens), a .webp/.jpg/.jpeg file
     * directly in <set>/media/, never a symlink, and its real path inside the real media directory.
     */
    private static function mediaFile(string $directory, mixed $name, string $what): string
    {
        if (!\is_string($name) || 1 !== preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/D', $name)) {
            throw new \InvalidArgumentException('Invalid file name of the ' . $what . '.');
        }
        $media = realpath($directory . '/media');

        foreach (['webp', 'jpg', 'jpeg'] as $extension) {
            $path = $directory . '/media/' . $name . '.' . $extension;

            if (is_link($path)) {
                throw new \InvalidArgumentException('The ' . $what . ' is a symbolic link; refused.');
            }

            if (!is_file($path)) {
                continue;
            }
            $real = realpath($path);

            if (false === $media || false === $real || !str_starts_with($real, $media . \DIRECTORY_SEPARATOR)) {
                throw new \InvalidArgumentException('The ' . $what . ' lies outside the media folder of the set; refused.');
            }

            return $real;
        }

        throw new \InvalidArgumentException('A file of the ' . $what . ' is missing.');
    }

    /** @param array<mixed> $nodes */
    private static function places(string $content, array $nodes): bool
    {
        return array_any($nodes, fn ($node): bool => \is_array($node) && (('page' === ($node['type'] ?? null) && $content === ($node['content'] ?? null)) || self::places($content, \is_array($node['children'] ?? null) ? $node['children'] : [])));
    }

    /**
     * The listing sections and slugs of the structure, checked before anything is changed.
     *
     * @param array<mixed> $nodes
     */
    private static function assertStructure(array $nodes, string $where): void
    {
        foreach ($nodes as $node) {
            if (!\is_array($node)) {
                throw new \InvalidArgumentException('Invalid demo structure node in the ' . $where . '.');
            }

            if ('listing' === ($node['type'] ?? null) && !\in_array($node['listing'] ?? 'news', ['blog', 'news'], true)) {
                throw new \InvalidArgumentException('Invalid listing section in the demo ' . $where . '.');
            }

            if (isset($node['section']) && ('listing' !== ($node['type'] ?? null) || !\is_string($node['section']) || 1 !== preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/D', $node['section']))) {
                throw new \InvalidArgumentException('Invalid demo listing membership section.');
            }

            // a system route by its stable key (contact, a legal page); the address follows the language of the visitor
            if ('builtin' === ($node['type'] ?? null) && !\in_array($node['value'] ?? null, self::SYSTEM_ROUTES, true)) {
                throw new \InvalidArgumentException('Unknown system route in the demo ' . $where . ': use ' . implode(', ', self::SYSTEM_ROUTES) . '.');
            }

            foreach ($node['slugs'] ?? [] as $locale => $slug) {
                if (!\is_string($slug) || 1 !== preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/D', $slug) || !isset($node['labels'][$locale])) {
                    throw new \InvalidArgumentException('Invalid slug of a demo listing or group.');
                }
            }
            self::assertStructure(\is_array($node['children'] ?? null) ? $node['children'] : [], $where);
        }
    }

    /**
     * Every `{{media:<name>}}` must be well-formed and name an image of the set; a stray `{{media:` is an error as well, so a
     * typo stops the load before anything is removed.
     *
     * @param list<string|int> $known
     */
    private static function assertPlaceholders(string $body, array $known, string $where): void
    {
        $count = preg_match_all('/\{\{media:([a-z0-9]+(?:-[a-z0-9]+)*)\}\}/', $body, $found);

        if (substr_count($body, '{{media:') !== $count) {
            throw new \InvalidArgumentException('A malformed media placeholder in the demo text ' . $where . '.');
        }

        foreach ($found[1] as $name) {
            if (!\in_array($name, $known, true)) {
                throw new \InvalidArgumentException('Unknown media placeholder "' . $name . '" in the demo text ' . $where . '.');
            }
        }
    }

    /**
     * Every `{{page:<content id>}}` of the blocks must be well-formed and name a content of the set.
     *
     * @param list<string|int> $contents
     */
    private static function assertPagePlaceholders(string $raw, array $contents, string $where): void
    {
        $count = preg_match_all('/\{\{page:([a-z0-9]+(?:-[a-z0-9]+)*)\}\}/', $raw, $found);

        if (substr_count($raw, '{{page:') !== $count) {
            throw new \InvalidArgumentException('A malformed page placeholder in the demo text ' . $where . '.');
        }

        foreach ($found[1] as $name) {
            if (!\in_array($name, $contents, true)) {
                throw new \InvalidArgumentException('Unknown page placeholder "' . $name . '" in the demo text ' . $where . '.');
            }
        }
    }

    /**
     * The optional blocks of a content: a JSON list in the stored block shape. Types, fields and limits are checked against the
     * catalog by the loader. Check JSON shapes here while objects and lists are still distinct.
     *
     * @param list<string|int> $locales languages of the content's texts
     *
     * @return array{blocks: list<array<array-key, mixed>>, raw: string}
     */
    private static function blocks(string $directory, string $id, array $locales): array
    {
        $file = $directory . '/content/' . $id . '.blocks.json';

        if (!is_file($file)) {
            return ['blocks' => [], 'raw' => ''];
        }

        if (is_link($file)) {
            throw new \InvalidArgumentException('A demo block file must not be a symbolic link: ' . $id . '.');
        }
        $raw = (string) file_get_contents($file);
        $name = basename($file);
        $blocks = [];

        foreach (SetJson::rows(SetJson::decode($raw, $name), $name) as $i => $entry) {
            $where = $name . '[' . $i . ']';
            SetJson::fields($entry, $where, [
                'id'          => 'string', 'type' => 'string', 'version' => 'int', 'shared' => 'object', 'translations' => 'object', 'omittedIn' => 'strings',
                'visibleFrom' => '?string', 'visibleUntil' => '?string', 'visibleFromDays' => '?int', 'visibleUntilDays' => '?int',
            ]);

            if (isset($entry->shared)) {
                self::blockValues($entry->shared, $where . '.shared');
            }

            foreach ($entry->translations ?? [] as $locale => $translation) {
                $path = $where . '.translations.' . $locale;
                self::blockValues(SetJson::object($translation, $path), $path);
            }
            $block = SetJson::record($entry);
            $blocks[] = $block;
            DemoVisibilityPeriod::offsets($block);

            foreach (array_keys(\is_array($block['translations'] ?? null) ? $block['translations'] : []) as $locale) {
                if (!\in_array($locale, $locales, true)) {
                    throw new \InvalidArgumentException('A block of ' . $id . ' has text for the language "' . $locale . '", which the content has no text file for.');
                }
            }
        }

        return ['blocks' => $blocks, 'raw' => $raw];
    }

    /** Block fields hold text or a list of flat records whose fields all hold text. */
    private static function blockValues(\stdClass $values, string $where): void
    {
        foreach (get_object_vars($values) as $name => $value) {
            if (\is_string($value)) {
                continue;
            }
            $path = $where . '.' . $name;

            foreach (SetJson::rows($value, $path) as $i => $item) {
                foreach (get_object_vars($item) as $key => $member) {
                    if (!\is_string($member)) {
                        throw new \InvalidArgumentException('Invalid ' . $path . '[' . $i . '].' . $key . ': expected text.');
                    }
                }
            }
        }
    }

    /** @return array<string, Text> */
    private static function texts(string $directory, string $id): array
    {
        $texts = [];

        foreach (BlogContent::LOCALES as $locale) {
            $file = $directory . '/content/' . $id . '.' . $locale . '.md';

            if (!is_file($file)) {
                continue;
            }
            $source = (string) file_get_contents($file);

            if (!str_starts_with($source, "---\n") || !str_contains($source, "\n---\n")) {
                throw new \InvalidArgumentException('A demo text lacks its front matter.');
            }
            [$head, $body] = explode("\n---\n", substr($source, 4), 2);

            $name = basename($file);
            $front = SetJson::object(SetJson::decode($head, $name, 8), $name);
            SetJson::fields($front, $name, [
                'title'   => 'string', 'slug' => 'string', 'excerpt' => 'string', 'imageAlt' => 'string',
                'eyebrow' => 'string', 'seoTitle' => '?string', 'teaserCaption' => 'string',
            ]);
            $meta = get_object_vars($front);

            foreach (['title', 'slug', 'excerpt', 'imageAlt'] as $field) {
                if (!\is_string($meta[$field] ?? null)) {
                    throw new \InvalidArgumentException('Invalid ' . $name . ': expected text for ' . $field . '.');
                }
            }
            $caption = $meta['teaserCaption'] ?? '';

            if (!\is_string($caption) || mb_strlen($caption) > 2000) {
                throw new \InvalidArgumentException('A lead picture caption must be text of at most 2000 characters.');
            }
            $eyebrow = $meta['eyebrow'] ?? '';

            if (!\is_string($eyebrow) || mb_strlen($eyebrow) > 200) {
                throw new \InvalidArgumentException('A demo eyebrow must be text of at most 200 characters.');
            }
            $seoTitle = $meta['seoTitle'] ?? null;
            $texts[$locale] = [
                'title'         => $meta['title'],
                'seoTitle'      => \is_string($seoTitle) ? $seoTitle : null,
                'slug'          => $meta['slug'],
                'excerpt'       => $meta['excerpt'],
                'imageAlt'      => $meta['imageAlt'],
                'body'          => trim($body),
                'eyebrow'       => $eyebrow,
                'teaserCaption' => $caption,
            ];
        }

        if ([] === $texts) {
            throw new \InvalidArgumentException('A demo content has no text.');
        }

        return $texts;
    }
}
