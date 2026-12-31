<?php

declare(strict_types=1);

use App\Core\Media\Application\MediaWriteLock;
use App\Kernel;
use Symfony\Component\Dotenv\Dotenv;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\FlockStore;

require \dirname(__DIR__, 2) . '/vendor/autoload.php';
$inheritedLockDsn = getenv('LOCK_DSN');
new Dotenv()->bootEnv(\dirname(__DIR__, 2) . '/.env');

if (false !== $inheritedLockDsn && $inheritedLockDsn !== ($_SERVER['LOCK_DSN'] ?? '')) {
    throw new LogicException('The probe lost the parent lock store during Dotenv bootstrap.');
}

$kernel = new Kernel('test', true);
$kernel->boot();
$container = $kernel->getContainer()->get('test.service_container');
$factory = $container->get('lock.factory');
$media = $container->get(MediaWriteLock::class);

if (!$factory instanceof LockFactory || !$media instanceof MediaWriteLock) {
    throw new LogicException('The synthetic probe requires the editor lock services.');
}
$route = $factory->createLock('managed-page-routes', 900);
$write = new LockFactory(new FlockStore($media->directory()))->createLock('media-write', 900);

try {
    // Independent nonblocking attempts at the exact usage/deletion barrier; no elapsed-time inference.
    echo json_encode(['route' => $route->acquire(), 'media' => $write->acquire()], JSON_THROW_ON_ERROR);
} finally {
    $write->release();
    $route->release();
    $kernel->shutdown();
}
