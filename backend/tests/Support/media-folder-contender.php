<?php

declare(strict_types=1);

use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Infrastructure\DoctrineMediaFolders;
use App\Core\Media\Infrastructure\FolderLookup;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Infrastructure\Persistence\DbalTreeStore;
use App\Core\Shared\Infrastructure\Persistence\DoctrineTransaction;
use App\Tests\Support\StorageRecords;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Dotenv\Dotenv;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\FlockStore;

if (!isset($argv) || 5 !== count($argv)) {
    exit(2);
}

require dirname(__DIR__, 2) . '/vendor/autoload.php';
new Dotenv()->bootEnv(dirname(__DIR__, 2) . '/.env');
$kernel = new App\Kernel('test', false);
$kernel->boot();
$container = $kernel->getContainer()->get('test.service_container');
$em = $container->get(EntityManagerInterface::class);
$storage = $argv[1];
$trees = new Trees(new DbalTreeStore($em, new DoctrineTransaction($em), new LockFactory(new FlockStore($storage))));
$folders = new DoctrineMediaFolders($em, new MediaWriteLock($storage), new FolderLookup($em), $container->get(Clock::class), $trees, StorageRecords::at($em, $storage));
fwrite(STDOUT, "ready\n");
fflush(STDOUT);

if ("start\n" !== fgets(STDIN)) {
    exit(2);
}

try {
    $folders->move($argv[2], ['revision' => (int) $argv[4], 'targetId' => $argv[3], 'position' => 'inside']);
    fwrite(STDOUT, "200\n");
} catch (Rejected $error) {
    fwrite(STDOUT, $error->reason->status() . "\n");
}
