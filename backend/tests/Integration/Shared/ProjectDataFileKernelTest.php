<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use App\Core\Media\Infrastructure\YamlMediaKeys;
use App\Kernel;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunInSeparateProcess;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Yaml\Yaml;

/** A build-out declares its media keys in config/project/media-keys.yaml; that data file is not container configuration (#1170). */
/** Works with and without the file: a build-out that keeps its own media-keys.yaml runs this test too, and the file is then only read. */
#[Group('serial')]
final class ProjectDataFileKernelTest extends TestCase
{
    // The fresh container compilation loads compiler classes that PHP cannot unload between tests.
    #[RunInSeparateProcess]
    #[PreserveGlobalState(false)]
    public function testTheKernelBootsWithTheDocumentedMediaKeysFileAndTheKeysLoad(): void
    {
        $project = dirname(__DIR__, 3) . '/config/project';
        $file = $project . '/media-keys.yaml';
        $cache = sys_get_temp_dir() . '/basic-kernel-1170-' . bin2hex(random_bytes(4));
        $fs = new Filesystem();
        $existed = is_file($file);
        $declared = 'project-home-hero';

        if ($existed) {
            // the build-out's own file: used read-only, never written or removed
            $data = Yaml::parseFile($file);
            $first = \is_array($data) && \is_array($data['keys'] ?? null) ? ($data['keys'][0]['key'] ?? null) : null;
            $declared = \is_string($first) ? $first : null;
        } else {
            $fs->dumpFile($file, "keys:\n  - { key: project-home-hero, kind: image, required: false, description: Home }\n");
        }

        try {
            // a fresh cache directory forces the container to be compiled with the file present
            $kernel = new class('test', true, $cache) extends Kernel {
                public function __construct(string $environment, bool $debug, private readonly string $cacheDirectory)
                {
                    parent::__construct($environment, $debug);
                }

                #[\Override]
                public function getCacheDir(): string
                {
                    return $this->cacheDirectory;
                }
            };
            $kernel->boot();
            $keys = $kernel->getContainer()->get('test.service_container')->get(YamlMediaKeys::class);

            self::assertInstanceOf(YamlMediaKeys::class, $keys);

            if (null !== $declared) {
                self::assertTrue($keys->declares($declared));
            }

            self::assertFalse($keys->declares('undeclared-key'));
            $kernel->shutdown();
        } finally {
            $fs->remove($existed ? [$cache] : [$file, $cache]);
        }
    }
}
