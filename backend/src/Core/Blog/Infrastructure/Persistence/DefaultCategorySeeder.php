<?php

declare(strict_types=1);

namespace App\Core\Blog\Infrastructure\Persistence;

use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Application\TaxonomyRepository;
use App\Core\Blog\Domain\BlogContent;
use App\Core\Blog\Domain\Term;
use App\Core\Blog\Domain\TermTranslation;
use App\Core\Shared\Application\Seeder;
use App\Core\Shared\Application\Trees;
use Symfony\Component\Uid\Uuid;

final readonly class DefaultCategorySeeder implements Seeder
{
    public function __construct(private BlogRepository $blog, private TaxonomyRepository $taxonomy, private Trees $trees, private \App\Core\Blog\Application\TaxonomyRoots $roots)
    {
    }

    public function seed(): void
    {
        if ($this->taxonomy->initialized()) {
            return;
        }
        $this->trees->run(Term::TREE, function (): void {
            $this->roots->require(Term::TREE);

            if ($this->taxonomy->initialized()) {
                return;
            }

            if ([] === $this->blog->terms()) {
                $this->trees->insertChild(Term::TREE, Term::DEFAULT_ID);
                $translations = array_map(static fn (string $locale): TermTranslation => new TermTranslation(Uuid::v7()->toRfc4122(), Term::DEFAULT_ID, $locale, 'Blog', 'blog'), BlogContent::LOCALES);
                $this->blog->saveTerm(new Term(Term::DEFAULT_ID), $translations);
            }
            $this->taxonomy->initialize();
        });
    }
}
