<?php

declare(strict_types=1);

use App\Core\Blog\Application\TaxonomyRootRemoval;
use App\Core\Blog\Application\TaxonomyRoots;
use App\Core\Blog\Application\WriteTaxonomy;
use App\Core\Shared\Application\Rejected;
use App\Kernel;
use Symfony\Component\Dotenv\Dotenv;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

require dirname(__DIR__, 2) . '/vendor/autoload.php';
new Dotenv()->bootEnv(dirname(__DIR__, 2) . '/.env');
$kernel = new Kernel('test', true);
$kernel->boot();
$container = $kernel->getContainer()->get('test.service_container');
$roots = $container->get(TaxonomyRoots::class);
assert($roots instanceof TaxonomyRoots);
$removal = $container->get(TaxonomyRootRemoval::class);
assert($removal instanceof TaxonomyRootRemoval);
$mode = $argv[1] ?? '';

if ('seed' === $mode) {
    $before = $roots->catalog();
    $roots->save(null, ['revision' => $before['revision'], 'labels' => ['en' => 'Independent process fixture']]);
    $after = $roots->catalog();
    $keys = array_values(array_diff(array_column($after['items'], 'key'), array_column($before['items'], 'key')));
    echo json_encode($removal->preview($keys[0], false), JSON_THROW_ON_ERROR);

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
        $write = $container->get(WriteTaxonomy::class);
        assert($write instanceof WriteTaxonomy);
        $write->save('categories', null, ['translations' => [['locale' => 'en', 'name' => 'Concurrent first child', 'slug' => 'race-' . substr(hash('sha256', $key), 0, 16)]]], $key);
        echo 'created';
    } elseif ('remove' === $mode) {
        $removal->remove($key, ['revision' => $preview['revision'], 'treeRevision' => $preview['treeRevision'], 'usageRevision' => $preview['usageRevision'], 'confirm' => true, 'acknowledgeLinks' => true], false);
        echo 'removed';
    } else {
        throw new LogicException('Unknown test operation.');
    }
} catch (Rejected $error) {
    echo $error->reason->value;
} catch (NotFoundHttpException) {
    echo 'not_found';
}
