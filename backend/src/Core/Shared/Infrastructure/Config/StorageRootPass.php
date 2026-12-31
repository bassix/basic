<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Config;

use Symfony\Component\DependencyInjection\Compiler\CompilerPassInterface;
use Symfony\Component\DependencyInjection\ContainerBuilder;

/**
 * Gives every user of the media and the mail storage its real path (#2284). It runs once per container build and after the
 * project configuration, never per request: moving a storage needs a new build. StoragePath refuses every link after that.
 */
final class StorageRootPass implements CompilerPassInterface
{
    public const array PARAMETERS = ['app.media_dir', 'app.mail_dir', 'app.newsletter.ledger_dir', 'app.identity.ledger_dir'];

    public function process(ContainerBuilder $container): void
    {
        foreach (array_filter(self::PARAMETERS, $container->hasParameter(...)) as $parameter) {
            // An environment value inside the path (the worker suffix of the tests) stays open; the directory above it is resolved.
            $configured = $container->getParameterBag()->resolveValue($container->getParameter($parameter));

            if (!\is_string($configured)) {
                throw new \InvalidArgumentException($parameter . ' must be the path of a directory.');
            }
            $container->setParameter($parameter, StorageRoot::resolve($configured));
        }
    }
}
