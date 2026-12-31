<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\DependencyInjection;

use App\Core\Contact\Application\ContactAttachmentTypes;
use Symfony\Component\DependencyInjection\Compiler\CompilerPassInterface;
use Symfony\Component\DependencyInjection\ContainerBuilder;

/** A type in `app.contact.attachments.types` that has no content check fails the container build with a clear message (#1160). */
final class ContactAttachmentTypesPass implements CompilerPassInterface
{
    public function process(ContainerBuilder $container): void
    {
        if (!$container->hasParameter('app.contact.attachments')) {
            return;
        }
        $settings = $container->getParameter('app.contact.attachments');
        $types = \is_array($settings) && \is_array($settings['types'] ?? null) ? $settings['types'] : [];

        foreach ($types as $type) {
            if (!\is_string($type) || !ContactAttachmentTypes::known(ltrim($type, '.'))) {
                throw new \InvalidArgumentException(\sprintf('app.contact.attachments.types: "%s" has no content check. Allowed: %s.', 'string' === get_debug_type($type) ? $type : get_debug_type($type), implode(', ', array_keys(ContactAttachmentTypes::MIME))));
            }
        }
    }
}
