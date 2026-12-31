<?php

declare(strict_types=1);

use App\Core\Media\Application\MediaRelease;
use App\Core\Media\Domain\MediaAsset;
use App\Kernel;
use App\Tests\Support\WorkerStorage;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Dotenv\Dotenv;
use Symfony\Component\Filesystem\Filesystem;

require dirname(__DIR__, 2) . '/vendor/autoload.php';
new Dotenv()->bootEnv(dirname(__DIR__, 2) . '/.env');
$kernel = new Kernel('test', true);
$kernel->boot();
$container = $kernel->getContainer()->get('test.service_container');
$em = $container->get(EntityManagerInterface::class);
assert($em instanceof EntityManagerInterface);
$id = $argv[2] ?? '';

if ('seed' === ($argv[1] ?? '')) {
    $directory = WorkerStorage::media() . '/public/' . $id . '/v1-' . str_repeat('a', 64);
    new Filesystem()->mkdir($directory);
    $image = imagecreatetruecolor(8, 8);
    assert(false !== $image);
    imagewebp($image, $directory . '/8.webp');
    $asset = new MediaAsset($id, str_repeat('a', 64));
    $asset->alt = ['en' => 'A picture for the commit boundary'];
    $size = filesize($directory . '/8.webp');
    assert(false !== $size);
    $asset->addVariant(8, 8, $size);
    $asset->markReady();
    $em->persist($asset);
    $em->flush();

    exit;
}

if ('before' === ($argv[1] ?? '')) {
    // wrapInTransaction flushes before its commit. Killing here must leave no acknowledged grant.
    $em->getEventManager()->addEventListener(['postFlush'], new class() {
        public function postFlush(): void
        {
            posix_kill(posix_getpid(), SIGKILL);
        }
    });
}
$release = $container->get(MediaRelease::class);
assert($release instanceof MediaRelease);
$release->change($id, ['version' => 1, 'released' => true], 'synthetic-commit-test');
// The second crash is after the application call returned, hence after the DB transaction committed.
posix_kill(posix_getpid(), SIGKILL);
