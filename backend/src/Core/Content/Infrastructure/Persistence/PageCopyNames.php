<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\PagePaths;
use App\Core\Content\Domain\PagePath;
use App\Core\Site\Application\StructureEntries;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Component\String\Slugger\AsciiSlugger;

/** Preview and creation share this calculation. Only creation holds the route lock. */
final readonly class PageCopyNames
{
    private const array WORDS = ['en' => 'copy', 'de' => 'Kopie', 'pl' => 'kopia', 'fr' => 'copie', 'es' => 'copia', 'nl' => 'kopie', 'it' => 'copia'];

    public function __construct(private Connection $db, private PagePaths $paths, private StructureEntries $structure, private AuthorizationCheckerInterface $authorization)
    {
    }

    /** @return array{title:string,slug:string,path:string} */
    public function proposal(string $locale, string $title, ?string $parent): array
    {
        $prefix = null === $parent ? '' : $this->prefix(EditorInput::id($parent, 'entry.parentId'), $locale);
        $word = self::WORDS[$locale];
        $suffix = ' (' . $word . ')';
        $title = rtrim(mb_substr($title, 0, 200 - mb_strlen($suffix)));
        $name = $title . $suffix;
        $base = new AsciiSlugger($locale)->slug($title)->lower()->toString();
        $suffix = ('' === $base ? '' : '-') . strtolower($word);
        $stem = rtrim(substr($base, 0, 160 - strlen($suffix)), '-') . $suffix;

        if ('' !== $prefix && $this->structure->pathReserved($prefix, $locale)) {
            EditorInput::fail('translations.' . $locale . '.slug', 'reserved');
        }
        $path = PagePath::compose($prefix, $stem, true);

        if (!$this->structure->pathReserved($path, $locale) && !$this->paths->resolve($locale, $path) instanceof \App\Core\Content\Application\PathMatch) {
            return ['title' => $name, 'slug' => $stem, 'path' => '/' . $locale . '/' . $path];
        }

        // One query for all numbered variants. Slugs contain no LIKE metacharacters.
        $pattern = PagePath::compose($prefix, substr($stem, 0, 130), true) . '%';
        $taken = array_fill_keys($this->db->fetchFirstColumn('SELECT path FROM page_path WHERE locale = ? AND path LIKE ?', [$locale, $pattern], [Types::STRING, Types::STRING]), true);

        for ($number = 2;; ++$number) {
            $end = $suffix . '-' . $number;
            $slug = rtrim(substr($base, 0, 160 - strlen($end)), '-') . $end;
            $path = PagePath::compose($prefix, $slug, true);

            if (!isset($taken[$path]) && !$this->structure->pathReserved($path, $locale)) {
                return ['title' => $name, 'slug' => $slug, 'path' => '/' . $locale . '/' . $path];
            }
        }
    }

    private function prefix(string $parent, string $locale): string
    {
        $rows = $this->db->fetchAllAssociative(
            'SELECT leaf.id AS page_id, ? AS locale' . EditorPathRead::COLUMNS
            . ' FROM tree_node leaf JOIN tree_node ancestor ON ancestor.tree_key = leaf.tree_key AND ancestor.lft <= leaf.lft AND ancestor.rgt >= leaf.rgt'
            . ' JOIN navigation_entry entry ON entry.id = ancestor.id LEFT JOIN page ancestor_page ON ancestor_page.node_id = ancestor.id'
            . ' LEFT JOIN page_translation segment ON segment.page_id = ancestor_page.id AND segment.locale = ? WHERE leaf.id = ? ORDER BY ancestor.lft',
            [$locale, $locale, $parent],
            [Types::STRING, Types::STRING, Types::STRING]
        );

        foreach ($rows as $row) {
            if (null !== $row['ancestor_page_id'] && !$this->authorization->isGranted('page.read', $row['ancestor_page_id'])) {
                throw new AccessDeniedException();
            }
        }
        $prefix = EditorPathRead::paths($rows)[$parent][$locale] ?? null;

        if (null === $prefix) {
            EditorInput::fail('translations.' . $locale . '.slug', 'parent_language');
        }

        return $prefix;
    }
}
