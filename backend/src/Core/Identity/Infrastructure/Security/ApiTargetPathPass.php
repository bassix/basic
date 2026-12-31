<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure\Security;

use Symfony\Component\DependencyInjection\Compiler\CompilerPassInterface;
use Symfony\Component\DependencyInjection\ContainerBuilder;

/** API authentication answers JSON, never a redirect that needs a target path (R-32-15, R-95-30). */
final class ApiTargetPathPass implements CompilerPassInterface
{
    public function process(ContainerBuilder $container): void
    {
        // Only the exception listener is stateless: the firewall still restores and persists signed-in sessions. Without
        // this a refused GET would store its address in a new session, and a visitor would get a session cookie and a row.
        foreach (['staff', 'customer'] as $firewall) {
            $container->getDefinition('security.exception_listener.' . $firewall)->setArgument('$stateless', true);
        }
    }
}
