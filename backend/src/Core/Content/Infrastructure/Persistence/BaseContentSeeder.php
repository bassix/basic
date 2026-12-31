<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\BaseContentSeed;
use App\Core\Content\Application\ContentModel;
use App\Core\Content\Application\ContentStore;
use App\Core\Content\Application\PageStore;
use App\Core\Content\Application\TrustedPageWriter;
use App\Core\Content\Domain\Block;
use App\Core\Content\Domain\Content;
use App\Core\Content\Domain\Page;
use App\Core\Content\Domain\PageContent;
use App\Core\Content\Domain\PageTranslation;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Site\Application\StructureEntries;
use Symfony\Component\Uid\Uuid;

final readonly class BaseContentSeeder implements BaseContentSeed
{
    private const array WELCOME = [
        'en' => 'Welcome to our website.',
        'de' => 'Willkommen auf unserer Website.',
        'pl' => 'Witamy na naszej stronie.',
        'fr' => 'Bienvenue sur notre site.',
        'es' => 'Bienvenidos a nuestro sitio.',
        'nl' => 'Welkom op onze website.',
        'it' => 'Benvenuti sul nostro sito.',
    ];
    private const array HOME_LABELS = ['en' => 'Home', 'de' => 'Start', 'pl' => 'Strona główna', 'fr' => 'Accueil', 'es' => 'Inicio', 'nl' => 'Home', 'it' => 'Home'];

    public function __construct(
        private ContentModel $model,
        private ContentStore $contents,
        private PageStore $pages,
        private TrustedPageWriter $writer,
        private StructureEntries $structure,
        private SiteLanguages $languages,
    ) {
    }

    public function seed(): void
    {
        $this->model->requireV4();

        if (null !== $this->structure->revision('nav:main')) {
            return;
        }
        $this->structure->run('nav:main', function (): void {
            if (0 !== $this->structure->revision('nav:main')) {
                return;
            }
            $intro = new Content(
                Uuid::v7()->toRfc4122(),
                'Home',
                [new Block(Uuid::v7()->toRfc4122(), 'text', 1, [], array_map(static fn (string $body): array => ['body' => $body], array_intersect_key(self::WELCOME, array_flip($this->locales()))))],
            );
            $this->contents->save($intro, 0);

            foreach ([self::HOME, self::BLOG] as $id) {
                $labels = self::HOME === $id ? self::HOME_LABELS : array_fill_keys($this->locales(), 'Blog');
                $translations = [];

                foreach ($this->locales() as $locale) {
                    $translations[] = new PageTranslation($locale, $labels[$locale], self::HOME === $id ? '' : 'blog');
                }

                if ([] === $translations) {
                    throw new \LogicException('The site requires a language.');
                }
                $entryId = Uuid::v7()->toRfc4122();
                $this->structure->createPage('nav:main', $entryId, $id, array_intersect_key($labels, array_flip($this->locales())), null, null);
                $this->pages->save(new Page(
                    $id,
                    $entryId,
                    $translations,
                    self::HOME === $id ? [new PageContent($intro->id)] : [],
                    type: self::HOME === $id ? 'page' : 'listing',
                    listingType: self::BLOG === $id ? 'blog' : null,
                ), 0);

                foreach ($this->locales() as $locale) {
                    $this->writer->language($id, $locale);
                }
            }
            $contactLabels = ['en' => 'Contact', 'de' => 'Kontakt', 'pl' => 'Kontakt', 'fr' => 'Contact', 'es' => 'Contacto', 'nl' => 'Contact', 'it' => 'Contatti'];
            $this->structure->createBuiltin('nav:main', Uuid::v7()->toRfc4122(), array_intersect_key($contactLabels, array_flip($this->locales())), 'contact');
        });
    }

    /** @return list<string> */
    private function locales(): array
    {
        return array_values(array_filter(array_keys(self::WELCOME), $this->languages->allows(...)));
    }
}
