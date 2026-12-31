<?php

declare(strict_types=1);

namespace App\Tests\Integration\Site;

use App\Core\Shared\Application\Trees;
use App\Core\Site\Application\DesignateHome;
use App\Core\Site\Application\PageRoutes;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Core\Site\Presentation\Console\SettingsHomeCommand;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\BufferedOutput;

/** `app:settings:home` (#1181): print, clear and set the home designation through the domain rule; dry run writes nothing. */
final class SettingsHomeCommandTest extends KernelTestCase
{
    private const string PAGE = '0197a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b';

    public function testPrintClearSetAndDryRun(): void
    {
        $this->seededWithHome();
        [$code, $text] = $this->invoke();
        self::assertSame(Command::SUCCESS, $code);
        self::assertStringContainsString('home: ' . self::PAGE, $text);

        [$code, $text] = $this->invoke(clear: true, dryRun: true);
        self::assertSame(Command::SUCCESS, $code);
        self::assertStringContainsString('-> none', $text);
        self::assertStringContainsString('Dry run', $text);
        self::assertSame(self::PAGE, $this->stored());

        [$code] = $this->invoke(clear: true);
        self::assertSame(Command::SUCCESS, $code);
        self::assertNull($this->stored());
        self::assertStringContainsString('home: none', $this->invoke()[1]);

        [$code] = $this->invoke(page: self::PAGE, dryRun: true);
        self::assertSame(Command::SUCCESS, $code);
        self::assertNull($this->stored());

        [$code] = $this->invoke(page: self::PAGE);
        self::assertSame(Command::SUCCESS, $code);
        self::assertSame(self::PAGE, $this->stored());
    }

    public function testUnknownPageAndBothOptionsFailAndWriteNothing(): void
    {
        $this->seededWithHome();

        [$code, $text] = $this->invoke(page: '0197a1b2-c3d4-7e5f-8a6b-000000000000');
        self::assertSame(Command::FAILURE, $code);
        self::assertStringContainsString('not a managed Page', $text);

        [$code] = $this->invoke(clear: true, page: self::PAGE);
        self::assertSame(Command::FAILURE, $code);
        self::assertSame(self::PAGE, $this->stored());
    }

    private function seededWithHome(): void
    {
        self::bootKernel();
        $c = self::getContainer();
        $c->get(SettingsSeeder::class)->seed();
        $pages = $c->get(PageStore::class);
        $pages->run(static fn () => $c->get(Trees::class)->run('nav:main', static function () use ($pages): void {
            $pages->fence();
            $pages->save(new ManagedPage(self::PAGE, '0197a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2c', 'page', ['en' => 'Home'], ['en' => ['slug' => 'old-home', 'automatic' => false]], null, published: true));
        }));
        $settings = $c->get(SiteRepository::class)->settings();
        self::assertNotNull($settings);
        $settings->changeHome(self::PAGE);
        $c->get(SiteRepository::class)->saveSettings($settings);
        $c->get(EntityManagerInterface::class)->clear();
    }

    private function stored(): ?string
    {
        self::getContainer()->get(EntityManagerInterface::class)->clear();

        return self::getContainer()->get(SiteRepository::class)->settings()?->homePageId;
    }

    /** @return array{int, string} */
    private function invoke(bool $clear = false, ?string $page = null, bool $dryRun = false): array
    {
        $this->stored();
        $c = self::getContainer();
        $output = new BufferedOutput();
        $code = (new SettingsHomeCommand(new DesignateHome($c->get(SiteRepository::class), $c->get(PageStore::class), $c->get(PageRoutes::class))))($output, $clear, $page, $dryRun);

        return [$code, $output->fetch()];
    }
}
