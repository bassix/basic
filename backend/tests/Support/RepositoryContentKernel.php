<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Site\Infrastructure\Persistence\FilesystemLegalContent;
use App\Kernel;
use Symfony\Component\Config\Loader\LoaderInterface;
use Symfony\Component\DependencyInjection\ContainerBuilder;

/**
 * The application kernel reading the real `content/` directory of the repository instead of `tests/Fixtures/content`
 * (test only; production configuration is untouched). Template contracts select starterTemplates explicitly,
 * excluding project overrides; other repository-content tests keep the effective content source.
 */
final class RepositoryContentKernel extends Kernel
{
    public function __construct(string $environment, bool $debug, private readonly bool $starterTemplates = false)
    {
        parent::__construct($environment, $debug);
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
        return $this->getProjectDir() . '/var/cache/' . $this->environment
            . ($this->starterTemplates ? '_starter_templates' : '_repository_content');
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

        $content = $this->getProjectDir() . '/../content';
        $starterTemplates = $this->starterTemplates;
        $loader->load(static function (ContainerBuilder $container) use ($content, $starterTemplates): void {
            $container->setParameter('app.content_dir', $content);

            if ($starterTemplates) {
                $container->getDefinition(FilesystemLegalContent::class)->setArgument('$projectOverrides', false);
            }
        });
    }
}
