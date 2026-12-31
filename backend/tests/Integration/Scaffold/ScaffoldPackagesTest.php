<?php

declare(strict_types=1);

namespace App\Tests\Integration\Scaffold;

use App\Tests\Support\ProbeKernel;
use League\CommonMark\CommonMarkConverter;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HtmlSanitizer\HtmlSanitizerInterface;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\RateLimiter\RateLimiterFactory;
use Symfony\Component\Security\Http\FirewallMapInterface;
use Symfony\Component\Yaml\Yaml;
use Twig\Environment;
use Twig\Loader\FilesystemLoader;

/**
 * Proves that the scaffold packages of step 11 are installed, registered and wired by the real kernel.
 */
#[Group('critical')]
final class ScaffoldPackagesTest extends KernelTestCase
{
    public function testLockFactoryAcquiresAndReleasesAnExclusiveLock(): void
    {
        $factory = $this->probe(ProbeKernel::ALIAS_LOCK_FACTORY);
        self::assertInstanceOf(LockFactory::class, $factory);

        $lock = $factory->createLock('scaffold-test');
        $competing = $factory->createLock('scaffold-test');

        self::assertTrue($lock->acquire());
        self::assertFalse($competing->acquire());

        $lock->release();
        self::assertTrue($competing->acquire());
        $competing->release();
    }

    public function testDefaultHtmlSanitizerDropsScripts(): void
    {
        $sanitizer = self::getContainer()->get(HtmlSanitizerInterface::class);
        self::assertInstanceOf(HtmlSanitizerInterface::class, $sanitizer);

        $clean = $sanitizer->sanitize('<p>Hello</p><script>alert(1)</script>');

        self::assertStringContainsString('<p>Hello</p>', $clean);
        self::assertStringNotContainsString('script', $clean);
    }

    public function testRateLimiterRejectsHitsOverTheConfiguredLimit(): void
    {
        $factory = $this->probe(ProbeKernel::ALIAS_RATE_LIMITER);
        self::assertInstanceOf(RateLimiterFactory::class, $factory);

        $limiter = $factory->create('scaffold-test-' . bin2hex(random_bytes(4)));

        self::assertTrue($limiter->consume()->isAccepted());
        self::assertFalse($limiter->consume()->isAccepted());
    }

    public function testSecurityBundleBootsWithPlaceholderFirewallsOnly(): void
    {
        $map = self::getContainer()->get(FirewallMapInterface::class);

        self::assertInstanceOf(FirewallMapInterface::class, $map);
    }

    public function testCommonMarkConvertsMarkdown(): void
    {
        $html = new CommonMarkConverter()->convert('**bold**')->getContent();

        self::assertSame("<p><strong>bold</strong></p>\n", $html);
    }

    public function testProjectTemplatesAreSearchedBeforeCoreTemplates(): void
    {
        $projectDir = self::getContainer()->getParameter('kernel.project_dir');
        self::assertIsString($projectDir);

        $configured = self::getContainer()->get('twig.loader.native_filesystem');
        self::assertInstanceOf(FilesystemLoader::class, $configured);
        $paths = \array_slice($configured->getPaths(), 0, 2);
        // The project folder is the parameter app.templates_project_dir: templates/project by default, the fixtures in tests.
        $services = Yaml::parseFile($projectDir . '/config/services.yaml');
        self::assertIsArray($services);
        self::assertSame('%kernel.project_dir%/templates/project', $services['parameters']['app.templates_project_dir']);
        self::assertSame([$projectDir . '/tests/Fixtures/templates/project', $projectDir . '/templates/core'], $paths);

        // Rebuild the configured search order on temporary fixture directories: a template that exists in both
        // directories must come from the project one, a template that exists only in core must still resolve.
        $fixtureRoot = sys_get_temp_dir() . '/basic-twig-order-' . bin2hex(random_bytes(6));
        $fixtures = [
            'project' => ['same.txt.twig' => 'project', 'project-only.txt.twig' => 'project-only'],
            'core'    => ['same.txt.twig' => 'core', 'core-only.txt.twig' => 'core-only'],
        ];
        $fixturePaths = array_map(static fn (string $path): string => $fixtureRoot . '/' . basename($path), $paths);

        try {
            foreach ($fixtures as $name => $files) {
                mkdir($fixtureRoot . '/' . $name, 0o777, true);

                foreach ($files as $file => $content) {
                    file_put_contents($fixtureRoot . '/' . $name . '/' . $file, $content);
                }
            }

            $twig = new Environment(new FilesystemLoader($fixturePaths));

            self::assertSame('project', $twig->render('same.txt.twig'));
            self::assertSame('core-only', $twig->render('core-only.txt.twig'));
            self::assertSame('project-only', $twig->render('project-only.txt.twig'));
        } finally {
            foreach ($fixtures as $name => $files) {
                foreach (array_keys($files) as $file) {
                    @unlink($fixtureRoot . '/' . $name . '/' . $file);
                }
                @rmdir($fixtureRoot . '/' . $name);
            }
            @rmdir($fixtureRoot);
        }
    }

    /**
     * @param array<mixed> $options
     */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        // Lock and rate limiter have no consumer yet, so the probe kernel exposes them under public aliases.
        return new ProbeKernel('test', true);
    }

    /**
     * Reads a public alias that only the probe kernel defines, so it is unknown to the static container analysis.
     */
    private function probe(string $alias): object
    {
        return self::getContainer()->get($alias);
    }
}
