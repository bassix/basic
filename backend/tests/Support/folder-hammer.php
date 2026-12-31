<?php

declare(strict_types=1);

use App\Core\Media\Application\MediaFolders;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Kernel;
use Symfony\Component\Dotenv\Dotenv;

require dirname(__DIR__, 2) . '/vendor/autoload.php';
new Dotenv()->bootEnv(dirname(__DIR__, 2) . '/.env');
$kernel = new Kernel('test', true);
$kernel->boot();
$folders = $kernel->getContainer()->get('test.service_container')->get(MediaFolders::class);
assert($folders instanceof MediaFolders);
$wait = (float) ($argv[1] ?? 0) - microtime(true);

if ($wait > 0) {
    usleep((int) ($wait * 1_000_000));
}

try {
    $parent = $argv[3] ?? '';
    $folders->change(null, ['name' => $argv[2] ?? '', 'parentId' => '' === $parent ? null : $parent]);
    echo 'created';
} catch (Rejected $error) {
    echo Rejection::NameConflict === $error->reason ? 'conflict' : $error->reason->value;
}
