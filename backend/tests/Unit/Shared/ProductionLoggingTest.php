<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use Monolog\Logger;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Bridge\Monolog\Handler\ConsoleHandler;
use Symfony\Bundle\MonologBundle\DependencyInjection\MonologExtension;
use Symfony\Bundle\MonologBundle\MonologBundle;
use Symfony\Component\Console\Output\BufferedOutput;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\DependencyInjection\ContainerBuilder;
use Symfony\Component\HttpFoundation\RequestStack;
use Symfony\Component\Yaml\Yaml;

#[Group('critical')]
final class ProductionLoggingTest extends TestCase
{
    public function testDeprecationsStayInTheDiagnosticLogWhileErrorsAndAuditEventsStayVisible(): void
    {
        $root = sys_get_temp_dir() . '/production-logs-' . bin2hex(random_bytes(6));
        mkdir($root, 0o700);
        $stream = fopen('php://memory', 'w+');
        self::assertIsResource($stream);
        $configuration = Yaml::parseFile(__DIR__ . '/../../../config/packages/monolog.yaml');
        self::assertIsArray($configuration);
        $production = $configuration['when@prod']['monolog'];
        self::assertIsArray($production);
        self::assertSame(30, $production['handlers']['deprecation']['max_files']);
        $container = new ContainerBuilder();
        $container->setParameter('kernel.logs_dir', $root);
        $container->setParameter('kernel.environment', 'prod');
        $container->setParameter('kernel.debug', false);
        $container->register('request_stack', RequestStack::class);
        new MonologBundle()->build($container);
        new MonologExtension()->load([$configuration['monolog'], $production], $container);
        $container->getDefinition('monolog.logger')->setPublic(true);
        $container->getDefinition('monolog.handler.console')->setPublic(true);

        // Capture the actual stderr handlers without writing test records to the test runner's stderr.
        foreach (['nested', 'security', 'abuse'] as $handler) {
            $definition = $container->getDefinition('monolog.handler.' . $handler);
            self::assertSame('php://stderr', $definition->getArgument(0));
            $definition->replaceArgument(0, $stream);
        }
        $container->compile();
        $output = new BufferedOutput(OutputInterface::VERBOSITY_DEBUG);
        $console = $this->service($container, 'monolog.handler.console');
        self::assertInstanceOf(ConsoleHandler::class, $console);
        $console->setOutput($output);

        try {
            foreach (['deprecation' => 'warning', 'security' => 'info', 'abuse' => 'info', 'app' => 'error'] as $channel => $level) {
                $logger = $container->get('app' === $channel ? 'monolog.logger' : 'monolog.logger.' . $channel);
                self::assertInstanceOf(Logger::class, $logger);
                $logger->log($level, 'probe-' . $channel);
            }
            $consoleText = $output->fetch();
            rewind($stream);
            $stderr = stream_get_contents($stream);
            self::assertIsString($stderr);
            self::assertStringNotContainsString('probe-deprecation', $consoleText . $stderr);

            foreach (['security', 'abuse', 'app'] as $channel) {
                self::assertStringContainsString('probe-' . $channel, $consoleText);
                self::assertStringContainsString('probe-' . $channel, $stderr);
            }
            $logs = glob($root . '/prod.deprecations-*.log');
            self::assertIsArray($logs);
            self::assertCount(1, $logs);
            $diagnostics = file_get_contents($logs[0]);
            self::assertIsString($diagnostics);
            self::assertStringContainsString('probe-deprecation', $diagnostics);
            self::assertStringNotContainsString('probe-security', $diagnostics);
        } finally {
            $container->get('monolog.handler_lifecycle_manager')->close();
            fclose($stream);
            $files = glob($root . '/*');

            foreach (false === $files ? [] : $files as $file) {
                unlink($file);
            }
            rmdir($root);
        }
    }

    private function service(ContainerBuilder $container, string $id): object
    {
        return $container->get($id);
    }
}
