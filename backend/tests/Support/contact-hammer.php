<?php

declare(strict_types=1);

/*
 * One competing process of the contact concurrency test (ParallelContactTest): boots the application kernel on its own
 * database connection like a php-fpm worker, posts the given JSON payload to /api/contact from the given client address
 * as often as asked and prints the status counts as JSON. Arguments: the payload, the client address, the attempts.
 */

use App\Kernel;
use Symfony\Component\Dotenv\Dotenv;
use Symfony\Component\HttpFoundation\Request;

require dirname(__DIR__, 2) . '/vendor/autoload.php';

new Dotenv()->bootEnv(dirname(__DIR__, 2) . '/.env');

$payload = $argv[1] ?? '{}';
$client = $argv[2] ?? '127.0.0.1';
$attempts = (int) ($argv[3] ?? 0);
$kernel = new Kernel('test', true);
$counts = [];

for ($i = 0; $i < $attempts; ++$i) {
    $request = Request::create('/api/contact', 'POST', server: ['REMOTE_ADDR' => $client, 'CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json'], content: $payload);
    $response = $kernel->handle($request);
    $kernel->terminate($request, $response);
    $counts[$response->getStatusCode()] = ($counts[$response->getStatusCode()] ?? 0) + 1;
}

echo json_encode($counts, JSON_THROW_ON_ERROR);
