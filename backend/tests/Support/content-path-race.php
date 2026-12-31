<?php

declare(strict_types=1);

use App\Core\Content\Application\PagePaths;
use App\Core\Content\Infrastructure\Persistence\PageWriteScope;
use App\Tests\Support\ContentV4Kernel;
use Doctrine\DBAL\Connection;
use Symfony\Component\Dotenv\Dotenv;

require dirname(__DIR__, 2) . '/vendor/autoload.php';
new Dotenv()->bootEnv(dirname(__DIR__, 2) . '/.env');
$kernel = new ContentV4Kernel('test', true);
$kernel->boot();
$container = $kernel->getContainer()->get('test.service_container');
$directory = $argv[1] ?? '';
$index = $argv[2] ?? '';
$root = $argv[3] ?? '';
$page = $argv[4] ?? '';
$slug = $argv[5] ?? '';
touch($directory . '/attempt-' . $index);
$container->get(PageWriteScope::class)->run($root, function () use ($container, $directory, $index, $page, $slug): void {
    touch($directory . '/entered-' . $index);

    if ('0' === $index) {
        $until = hrtime(true) + 10_000_000_000;

        while (!is_file($directory . '/release')) {
            if (hrtime(true) >= $until) {
                throw new RuntimeException('Content path race barrier timed out.');
            }
            usleep(1000);
        }
    }
    $container->get(Connection::class)->update('page_translation', ['slug' => $slug], ['page_id' => $page]);
    $container->get(PagePaths::class)->rebuild($page);
});
echo 'committed';
