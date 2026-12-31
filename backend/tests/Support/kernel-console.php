<?php

declare(strict_types=1);

use App\Tests\Support\ContentV4Kernel;
use App\Tests\Support\ProbeKernel;
use App\Tests\Support\SeedWithoutKeyKernel;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Input\ArrayInput;
use Symfony\Component\Console\Output\ConsoleOutput;
use Symfony\Component\Dotenv\Dotenv;

require __DIR__ . '/../../vendor/autoload.php';
new Dotenv()->bootEnv(__DIR__ . '/../../.env');

// No migrations or writes: the calling test keeps its own DAMA transaction.
$kernel = match ($argv[1] ?? '') {
    'seed-container'     => new SeedWithoutKeyKernel('test', true),
    'content-v4-openapi' => new ContentV4Kernel('test', true),
    'probe-openapi'      => new ProbeKernel('test', true),
    default              => throw new InvalidArgumentException('Unknown kernel console task.'),
};

try {
    $kernel->boot();
    $status = 0;

    if (\in_array($argv[1], ['probe-openapi', 'content-v4-openapi'], true)) {
        $application = new Application($kernel);
        $application->setAutoExit(false);
        $status = $application->run(new ArrayInput(['command' => 'api:openapi:export']), new ConsoleOutput());
    }
} finally {
    $kernel->shutdown();
}

exit($status);
