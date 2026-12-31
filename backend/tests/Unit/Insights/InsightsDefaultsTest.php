<?php

declare(strict_types=1);

namespace App\Tests\Unit\Insights;

use App\Core\Insights\Infrastructure\DependencyInjection\DeprecatedInsightsParameterPass;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\DependencyInjection\ContainerBuilder;
use Symfony\Component\Yaml\Yaml;

#[Group('critical')]
final class InsightsDefaultsTest extends TestCase
{
    public function testTheStarterEnablesStatisticsThroughTheManifestAlone(): void
    {
        $root = \dirname(__DIR__, 3) . '/config';
        $config = Yaml::parseFile($root . '/packages/insights.yaml');
        self::assertSame(['parameters' => ['app.insights.retention_days' => 400, 'app.insights.respect_gpc' => true]], $config);
        self::assertTrue(Yaml::parseFile($root . '/modules.yaml')['modules']['statistics']['default']);
    }

    public function testAnObsoleteBuildOutOverrideDirectsTheOperatorToModules(): void
    {
        $container = new ContainerBuilder();
        $pass = new DeprecatedInsightsParameterPass();
        $handler = new class() {
            /** @var list<string> */
            public array $messages = [];

            public function __invoke(int $type, string $message): bool
            {
                $this->messages[] = $message;

                return true;
            }
        };
        set_error_handler($handler, \E_USER_DEPRECATED);

        try {
            $pass->process($container);
            self::assertCount(0, $handler->messages);
            $container->setParameter(DeprecatedInsightsParameterPass::PARAMETER, false);
            $pass->process($container);
        } finally {
            restore_error_handler();
        }
        self::assertCount(1, $handler->messages);
        self::assertStringContainsString(DeprecatedInsightsParameterPass::PARAMETER, $handler->messages[0]);
        self::assertStringContainsString('Modules', $handler->messages[0]);
    }
}
