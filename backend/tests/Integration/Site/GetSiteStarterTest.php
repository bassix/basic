<?php

declare(strict_types=1);

namespace App\Tests\Integration\Site;

use App\Core\Shared\Application\Trees;
use App\Core\Site\Application\GetSite;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/** `home.starter` on content model v3 follows the designation itself, not the public paths (#1998). */
final class GetSiteStarterTest extends KernelTestCase
{
    private const string PAGE = '0197a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a3b';

    public function testNoDesignationShowsThePresentation(): void
    {
        self::bootKernel();
        self::getContainer()->get(SettingsSeeder::class)->seed();

        $site = (self::getContainer()->get(GetSite::class))();
        self::assertIsArray($site);
        self::assertTrue($site['home']['starter']);
    }

    public function testADesignatedPageWithoutPublicPathsStillEndsThePresentation(): void
    {
        $home = $this->designated(true);

        self::assertSame([], $home['paths'], 'the designated Page has no publicly available translation');
        self::assertFalse($home['starter'], 'the operator designated a home');
    }

    /** @return array{paths: array<string, string>, starter: bool} */
    private function designated(bool $published): array
    {
        self::bootKernel();
        $c = self::getContainer();
        $c->get(SettingsSeeder::class)->seed();
        $pages = $c->get(PageStore::class);
        // an unpublished Page has no publicly available translation, so its public paths are empty
        $pages->run(static fn () => $c->get(Trees::class)->run('nav:main', static function () use ($pages, $published): void {
            $pages->fence();
            $pages->save(new ManagedPage(self::PAGE, '0197a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a3c', 'page', ['en' => 'Home'], ['en' => ['slug' => 'designated-home', 'automatic' => false]], null, published: $published));
        }));
        $settings = $c->get(SiteRepository::class)->settings();
        self::assertNotNull($settings);
        $settings->changeHome(self::PAGE);
        $c->get(SiteRepository::class)->saveSettings($settings);
        $c->get(EntityManagerInterface::class)->clear();

        $site = ($c->get(GetSite::class))();
        self::assertIsArray($site);

        return $site['home'];
    }
}
