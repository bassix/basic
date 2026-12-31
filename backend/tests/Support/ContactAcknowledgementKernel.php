<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Kernel;
use Symfony\Component\Config\Loader\LoaderInterface;
use Symfony\Component\DependencyInjection\Compiler\CompilerPassInterface;
use Symfony\Component\DependencyInjection\Compiler\PassConfig;
use Symfony\Component\DependencyInjection\ContainerBuilder;

/** Contact-only policy fixtures; never change the shared test kernel or its lifecycle. */
final class ContactAcknowledgementKernel extends Kernel
{
    public function __construct(private readonly bool $requireAcknowledgement, private readonly bool $withProbeExtension = false)
    {
        parent::__construct('test', true);
    }

    #[\Override]
    public function boot(): void
    {
        if (!$this->booted) {
            TestKernelCache::refresh($this->getProjectDir(), $this->getCacheDir());
        }

        parent::boot();
    }

    #[\Override]
    public function getCacheDir(): string
    {
        return $this->getProjectDir() . '/var/cache/test_contact_' . ($this->requireAcknowledgement ? 'acknowledgement' : 'notice') . ($this->withProbeExtension ? '_extension' : '');
    }

    #[\Override]
    public function getBuildDir(): string
    {
        return $this->getCacheDir();
    }

    #[\Override]
    public function registerContainerConfiguration(LoaderInterface $loader): void
    {
        parent::registerContainerConfiguration($loader);
        $required = $this->requireAcknowledgement;
        $withProbeExtension = $this->withProbeExtension;
        $loader->load(static function (ContainerBuilder $container) use ($required, $withProbeExtension): void {
            $container->setParameter('app.contact.require_acknowledgement', $required);

            if ($withProbeExtension) {
                $container->register(ProbeContactFormExtension::class)->addTag('app.contact_form_extension');
                $container->register(RecordingContactRequestHandler::class)->setAutowired(true)
                    ->addTag('messenger.message_handler', ['bus' => 'event.bus', 'priority' => -10]);
            }
            $container->addCompilerPass(new class() implements CompilerPassInterface {
                public function process(ContainerBuilder $container): void
                {
                    foreach ($container->findTaggedServiceIds('app.contact_form_extension') as $id => $_) {
                        $definition = $container->getDefinition($id);

                        if (str_starts_with((string) $definition->getClass(), 'App\\Project\\')) {
                            $definition->clearTag('app.contact_form_extension');
                        }
                    }
                }
            }, PassConfig::TYPE_BEFORE_OPTIMIZATION);
        });
    }
}
