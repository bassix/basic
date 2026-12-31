<?php

declare(strict_types=1);

namespace App\Core\Insights\Infrastructure\DependencyInjection;

use Symfony\Component\DependencyInjection\Compiler\CompilerPassInterface;
use Symfony\Component\DependencyInjection\ContainerBuilder;

final class DeprecatedInsightsParameterPass implements CompilerPassInterface
{
    public const string PARAMETER = 'app.insights.enabled';

    public function process(ContainerBuilder $container): void
    {
        if ($container->hasParameter(self::PARAMETER)) {
            trigger_deprecation('bassix/basic', '3.8', 'The parameter "app.insights.enabled" is ignored and will be rejected in 4.0. Remove it and switch Statistics on or off in Modules.');
        }
    }
}
