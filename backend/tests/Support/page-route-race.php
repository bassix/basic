<?php

declare(strict_types=1);

use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Trees;
use App\Core\Site\Application\NavigationRoots;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\PageContent;
use App\Core\Site\Application\PagePlacements;
use App\Core\Site\Application\PageRoutes;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Application\WritePages;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Infrastructure\Persistence\DoctrinePageStore;
use App\Kernel;
use Doctrine\DBAL\DriverManager;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Dotenv\Dotenv;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\DoctrineDbalStore;
use Symfony\Component\Lock\Store\InMemoryStore;
use Symfony\Component\Security\Core\Authorization\AccessDecision;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;

require dirname(__DIR__, 2) . '/vendor/autoload.php';
new Dotenv()->bootEnv(dirname(__DIR__, 2) . '/.env');
$kernel = new Kernel('test', true);
$kernel->boot();
$container = $kernel->getContainer()->get('test.service_container');
$em = $container->get(EntityManagerInterface::class);
assert($em instanceof EntityManagerInterface);
$directory = $argv[1] ?? '';
$index = $argv[2] ?? '';
$mode = $argv[3] ?? '';
$raw = file_get_contents($directory . '/input.json');

if (false === $raw) {
    throw new RuntimeException('Missing synthetic race input.');
}
$input = json_decode($raw, true, flags: JSON_THROW_ON_ERROR);
$lockConnection = DriverManager::getConnection($em->getConnection()->getParams());
$locks = new LockFactory('lost' === $mode ? new DoctrineDbalStore($lockConnection, gcProbability: 0) : new InMemoryStore());
$store = new class(new DoctrinePageStore($em, $locks), $directory, $index) implements PageStore {
    private bool $written = false;
    private bool $paused = false;
    public function __construct(private readonly PageStore $inner, private readonly string $directory, private readonly string $index)
    {
    }
    public function all(): array
    {
        $rows = $this->inner->all();

        if ($this->written && !$this->paused) {
            $this->paused = true;
            touch($this->directory . '/projected-' . $this->index);
            $this->wait('commit');
        }

        return $rows;
    }
    public function get(string $id): ?ManagedPage
    {
        return $this->inner->get($id);
    }
    public function save(ManagedPage $page): void
    {
        $this->inner->save($page);
        $this->written = true;
    }
    public function remove(string $id): void
    {
        $this->inner->remove($id);
    }
    public function fence(): void
    {
        $this->inner->fence();
    }
    public function run(callable $work): mixed
    {
        return $this->inner->run(function () use ($work): mixed {
            touch($this->directory . '/entered-' . $this->index);
            $this->wait('start');

            return $work();
        });
    }
    private function wait(string $name): void
    {
        $until = hrtime(true) + 10_000_000_000;

        while (!is_file($this->directory . '/' . $name)) {
            if (hrtime(true) >= $until) {
                throw new RuntimeException('Synthetic race barrier timed out.');
            }
            usleep(1000);
        }
    }
};
$trees = $container->get(Trees::class);
$entries = $container->get(NavigationStore::class);
$roots = $container->get(NavigationRoots::class);
$content = $container->get(PageContent::class);
$routes = new PageRoutes($store, $roots, $entries, $trees, $content);
$authorization = new class() implements AuthorizationCheckerInterface {
    public function isGranted(mixed $attribute, mixed $subject = null, ?AccessDecision $accessDecision = null): bool
    {
        return true;
    }
};
$write = new WritePages($store, $routes, $entries, $roots, $trees, $content, $authorization, new PagePlacements($store, $entries, $roots, $routes), $container->get(App\Core\Site\Application\StructureEntries::class), $container->get(App\Core\Shared\Application\DocumentWrites::class));

try {
    $id = $write->save(null, $input['body'], $input['roots'][(int) $index]);
    echo json_encode(['status' => 200, 'id' => $id], JSON_THROW_ON_ERROR);
} catch (Rejected $error) {
    echo json_encode(['status' => $error->reason->status(), 'code' => $error->reason->value], JSON_THROW_ON_ERROR);
}
