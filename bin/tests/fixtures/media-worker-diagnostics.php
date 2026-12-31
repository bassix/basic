<?php

declare(strict_types=1);

use App\Core\Shared\Infrastructure\Logging\RedactSensitiveDataProcessor;
use Symfony\Bundle\MonologBundle\DependencyInjection\MonologExtension;
use Symfony\Bundle\MonologBundle\MonologBundle;
use Symfony\Component\DependencyInjection\ContainerBuilder;
use Symfony\Component\HttpFoundation\RequestStack;
use Symfony\Component\Yaml\Yaml;

require '/var/www/html/backend/vendor/autoload.php';
require '/diagnostics-routes.php';
require '/diagnostics-redactor.php';

$root = '/var/www/html/backend/var/log';
if ('write' === $argv[1]) {
    $configuration = Yaml::parseFile('/diagnostics-monolog.yaml');
    $container = new ContainerBuilder();
    $container->setParameter('kernel.logs_dir', $root);
    $container->setParameter('kernel.environment', 'prod');
    $container->setParameter('kernel.debug', false);
    $container->register('request_stack', RequestStack::class);
    new MonologBundle()->build($container);
    new MonologExtension()->load([$configuration['monolog'], $configuration['when@prod']['monolog']], $container);
    $container->getDefinition('monolog.logger')->setPublic(true);
    $container->compile();
    $logger = $container->get('monolog.logger.deprecation');
    $logger->pushProcessor(new RedactSensitiveDataProcessor());
    $logger->warning('media-worker-persistence-probe', ['email' => 'diagnostic-canary@example.invalid']);
    $container->get('monolog.handler_lifecycle_manager')->close();
    exit(0);
}

$files = glob($root . '/prod.deprecations-*.log');
if (1 !== count($files)) {
    throw new RuntimeException('Expected one retained diagnostic file.');
}
$text = file_get_contents($files[0]);
if (!str_contains($text, 'media-worker-persistence-probe') || !str_contains($text, '[redacted]') || str_contains($text, 'diagnostic-canary@example.invalid')) {
    throw new RuntimeException('Retained diagnostic or redaction was lost.');
}
echo "Retained redacted diagnostic after container replacement.\n";
