<?php

declare(strict_types=1);

/*
 * One competing process of the limiter concurrency test (ParallelLimiterTest): boots the probe kernel on its own
 * database connection, consumes the shared `contact_ip` limiter for the given key as often as asked and prints the
 * counts as JSON. Arguments: the limiter key and the number of attempts.
 */

use App\Tests\Support\ProbeKernel;
use Symfony\Component\DependencyInjection\ContainerInterface;
use Symfony\Component\Dotenv\Dotenv;
use Symfony\Component\RateLimiter\RateLimiterFactoryInterface;

require dirname(__DIR__, 2) . '/vendor/autoload.php';

new Dotenv()->bootEnv(dirname(__DIR__, 2) . '/.env');

$key = $argv[1] ?? '';
$attempts = (int) ($argv[2] ?? 0);
$kernel = new ProbeKernel('test', true);
$kernel->boot();

/** Reads a public alias that only the probe kernel defines, so it is unknown to the static container analysis. */
$probe = static fn (ContainerInterface $container, string $alias): object => $container->get($alias);
$factory = $probe($kernel->getContainer(), ProbeKernel::ALIAS_CONTACT_IP_LIMITER);

if (!$factory instanceof RateLimiterFactoryInterface) {
    throw new RuntimeException('The probe limiter alias is not a rate limiter factory.');
}

$counts = ['accepted' => 0, 'limited' => 0, 'errors' => 0];

for ($i = 0; $i < $attempts; ++$i) {
    try {
        ++$counts[$factory->create($key)->consume()->isAccepted() ? 'accepted' : 'limited'];
    } catch (Throwable) {
        ++$counts['errors'];
    }
}

echo json_encode($counts, JSON_THROW_ON_ERROR);
