<?php

declare(strict_types=1);

/*
 * PHPStan objectManagerLoader (phpstan.dist.neon, pattern of the phpstan/phpstan-doctrine README "Example for
 * Symfony 5"). Boots the kernel in the test environment: .env.test selects DB=sqlite with the SQLite URL, so the
 * analysis needs neither a database server nor a connection.
 */

use App\Kernel;
use Symfony\Component\Dotenv\Dotenv;

require __DIR__ . '/../vendor/autoload.php';

$_SERVER['APP_ENV'] = $_ENV['APP_ENV'] = 'test';
new Dotenv()->bootEnv(__DIR__ . '/../.env');

$kernel = new Kernel('test', (bool) $_SERVER['APP_DEBUG']);
$kernel->boot();

return $kernel->getContainer()->get('doctrine')->getManager();
