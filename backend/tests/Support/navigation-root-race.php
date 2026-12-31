<?php

declare(strict_types=1);

use App\Core\Shared\Application\Rejected;
use App\Core\Site\Application\NavigationRootRemoval;
use App\Core\Site\Application\NavigationRoots;
use App\Core\Site\Application\WriteNavigation;
use App\Kernel;
use Symfony\Component\Dotenv\Dotenv;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

require dirname(__DIR__, 2) . '/vendor/autoload.php';
new Dotenv()->bootEnv(dirname(__DIR__, 2) . '/.env');
$kernel = new Kernel('test', true);
$kernel->boot();
$container = $kernel->getContainer()->get('test.service_container');
$roots = $container->get(NavigationRoots::class);
assert($roots instanceof NavigationRoots);
$removal = $container->get(NavigationRootRemoval::class);
assert($removal instanceof NavigationRootRemoval);
$mode = $argv[1] ?? '';

if ('seed' === $mode) {
    $before = $roots->catalog();
    $roots->save(null, ['revision' => $before['revision'], 'labels' => ['en' => 'Independent process fixture']]);
    $after = $roots->catalog();
    $keys = array_values(array_diff(array_column($after['items'], 'key'), array_column($before['items'], 'key')));
    echo json_encode($removal->preview($keys[0]), JSON_THROW_ON_ERROR);

    exit(0);
}
$preview = json_decode($argv[3] ?? '', true, flags: JSON_THROW_ON_ERROR);
assert(is_array($preview));
$key = $preview['key'];
assert(is_string($key));
$wait = (float) ($argv[2] ?? 0) - microtime(true);

if ($wait > 0) {
    usleep((int) ($wait * 1_000_000));
}

try {
    if ('insert' === $mode) {
        $write = $container->get(WriteNavigation::class);
        assert($write instanceof WriteNavigation);
        $write->save(null, ['revision' => $preview['treeRevision'], 'labels' => ['en' => 'Concurrent first child'], 'target' => ['type' => 'page', 'value' => 'blog'], 'visible' => true, 'newTab' => false], $key);
        echo 'created';
    } elseif ('remove' === $mode) {
        $removal->remove($key, ['revision' => $preview['revision'], 'treeRevision' => $preview['treeRevision'], 'usageRevision' => $preview['usageRevision'], 'confirm' => true]);
        echo 'removed';
    } else {
        throw new LogicException('Unknown test operation.');
    }
} catch (Rejected $error) {
    echo $error->reason->value;
} catch (NotFoundHttpException) {
    echo 'not_found';
}
