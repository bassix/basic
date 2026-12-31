<?php

declare(strict_types=1);

use App\Kernel;

// Deployment pre-check (#2067): builds the module manifest exactly as the kernel does, from this image and the host
// environment, without a database, a cache or the entrypoint. A refused APP_MODULES_AVAILABLE ends with exit 1.
require_once \dirname(__DIR__) . '/vendor/autoload.php';

$kernel = new Kernel('prod', false);

try {
    $kernel->installationModules($kernel->getProjectDir() . '/config');
} catch (\InvalidArgumentException $error) {
    fwrite(\STDERR, $error->getMessage() . "\n");

    exit(1);
}
