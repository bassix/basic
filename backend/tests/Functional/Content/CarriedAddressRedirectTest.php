<?php

declare(strict_types=1);

namespace App\Tests\Functional\Content;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Content\Application\DevelopmentPages;
use App\Core\Content\Application\TrustedPageWriter;
use App\Core\Shared\Application\Records\RecordTable;
use App\Core\Shared\Application\Trees;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Domain\NavigationEntry;
use App\Tests\Support\CarryOver;
use App\Tests\Support\ContentV4Kernel;
use App\Tests\Support\CustomerNumberRegister;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;

/** An address that redirected on the old site redirects on the new one, asked over HTTP (#2600). */
#[Group('content-v4')]
final class CarriedAddressRedirectTest extends ApiTestCase
{
    use CarryOver;
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = false;

    public function testAFormerAddressLeadsToThePageAfterTheImport(): void
    {
        $page = $this->publishedPage();
        self::sample(self::db(), 'page_path', ['page_id' => $page, 'entry_id' => null, 'locale' => 'fr', 'path' => 'nos-travaux', 'path_key' => hash('sha256', 'nos-travaux'), 'current' => false]);
        $client = $this->assertRedirectsAfterTheImport('nos-travaux', '/fr/references');
        self::assertSame(200, $client->request('GET', '/api/pages/fr/references')->getStatusCode());
    }

    public function testAFormerAddressLeadsToTheGroupAfterTheImport(): void
    {
        $node = (string) self::db()->fetchOne('SELECT node_id FROM page WHERE id = ?', [$this->publishedPage()]);
        $group = Uuid::v7()->toRfc4122();
        $trees = self::getContainer()->get(Trees::class);
        $trees->run('nav:main', static function () use ($trees, $group, $node): void {
            $trees->insertChild('nav:main', $group);
            self::getContainer()->get(NavigationStore::class)->save(new NavigationEntry($group, ['fr' => 'Magazine'], 'group', '', address: ['enabled' => true, 'slugs' => ['fr' => ['slug' => 'magazine', 'automatic' => true]], 'mode' => 'overview', 'depth' => 'all_levels']));
            $trees->moveSubtree('nav:main', $node, $group);
        });

        foreach (['magazine' => true, 'themes' => false] as $path => $current) {
            self::sample(self::db(), 'page_path', ['page_id' => null, 'entry_id' => $group, 'locale' => 'fr', 'path' => $path, 'path_key' => hash('sha256', $path), 'current' => $current]);
        }
        $client = $this->assertRedirectsAfterTheImport('themes', '/fr/magazine');
        self::assertSame('group', $client->request('GET', '/api/pages/fr/magazine')->toArray()['type']);
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }

    /** A page of the content set with the French address `references`. */
    private function publishedPage(): string
    {
        $this->seeded(static fn () => self::getContainer()->get(DevelopmentPages::class)->load());
        $page = (string) self::db()->fetchOne("SELECT page_id FROM page_path WHERE locale = 'fr' AND path = 'references'");
        self::getContainer()->get(TrustedPageWriter::class)->language($page, 'fr');

        return $page;
    }

    private function assertRedirectsAfterTheImport(string $former, string $target): Client
    {
        $path = (string) $this->export()->path;

        // The new installation has the page or the Group of the content set, without its history.
        self::db()->delete('page_path', ['path' => $former]);

        foreach (array_filter($this->tables(), static fn (RecordTable $table): bool => !$table->helper && [] === $table->replaces) as $table) {
            self::db()->executeStatement('DELETE FROM ' . $table->name);
        }
        CustomerNumberRegister::clear(self::db());
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        self::assertSame(404, $client->request('GET', '/api/pages/fr/' . $former)->getStatusCode());
        $this->import($path);
        self::assertSame($target, $client->request('GET', '/api/pages/fr/' . $former)->toArray()['redirectTo']);

        return $client;
    }
}
