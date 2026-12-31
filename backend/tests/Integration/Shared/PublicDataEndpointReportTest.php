<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Process\Process;

/** Real router and service wiring need backend dependencies, which the shell-only Tooling job does not install. */
#[Group('critical')]
#[Group('serial')]
final class PublicDataEndpointReportTest extends TestCase
{
    public function testTheInventoryClassifiesTheRealRouterAgainstTheBuildOutManifestAndRefusesDrift(): void
    {
        $output = $this->runPhp(['-r', <<<'PHP'
declare(strict_types=1);

$loader = require getenv('T_ROOT') . '/backend/vendor/autoload.php';
require getenv('CONF') . '/public-data-endpoints.php';
$reportKernel = publicDataReportKernel();
$cache = $reportKernel->getCacheDir();
if ($cache !== $reportKernel->getCacheDir() || $cache === publicDataReportKernel()->getCacheDir()) {
    throw new RuntimeException('Each report must have its own stable container cache.');
}
new Symfony\Component\Dotenv\Dotenv()->bootEnv(getenv('T_ROOT') . '/backend/.env');
$kernel = new App\Kernel('dev', false);
$kernel->boot();
$routes = $kernel->getContainer()->get('router')->getRouteCollection();
// The manifest lives outside the starter's autoload tree. Resolve its probe from the same fixture.
$loader->addClassMap([
    App\Project\Services\ServiceRetention::class => $argv[1] . '/backend/src/Project/Services/ServiceRetention.php',
]);
$definitions = App\Core\Shared\Infrastructure\Config\ModuleManifest::load(
    getenv('T_ROOT') . '/backend/config/modules.yaml',
    $argv[1] . '/backend/config/project/modules.yaml',
);
$states = new class implements App\Core\Shared\Application\ModuleStates {
    public function active(string $id): ?bool { return null; }
    public function save(string $id, bool $active): void {}
};
$modules = new App\Core\Shared\Application\ModuleGate($definitions, $states, new Psr\Log\NullLogger());
$newsletter = new class implements App\Core\Shared\Application\NewsletterAvailability {
    public function canSend(): bool { return false; }
};
$registration = new class implements App\Core\Shared\Application\CustomerRegistrationMode {
    public function current(): string { return 'invitation'; }
};
$attachments = new App\Core\Contact\Application\ContactAttachmentPolicy(['enabled' => true, 'types' => ['pdf']]);
// New project operations must be visible even when their purpose and access rules are not classified yet.
$routes->add('project_intake', new Symfony\Component\Routing\Route('/api/project/intake{._format}', methods: ['POST', 'PUT', 'PATCH', 'DELETE']));
$routes->add('project_lookup', new Symfony\Component\Routing\Route('/project/lookup', methods: ['GET']));
$routes->add('project_any_method', new Symfony\Component\Routing\Route('/project/any-method'));
$routes->add('project_duplicate', new Symfony\Component\Routing\Route('/api/newsletter/subscribe', methods: ['POST']));
$routes->add('project_format_duplicate', new Symfony\Component\Routing\Route('/api/newsletter/subscribe{._format}', methods: ['POST']));
$routes->add('project_list_duplicate', new Symfony\Component\Routing\Route('/api/newsletter/lists', methods: ['GET', 'HEAD']));
foreach (publicDataEndpoints($routes, $modules, $newsletter, $registration, $attachments) as $row) {
    echo implode(' | ', $row) . "\n";
}
// Source drift is an error, never a silently successful empty report.
try {
    publicDataEndpoints(new Symfony\Component\Routing\RouteCollection(), $modules, $newsletter, $registration, $attachments);
    exit(4);
} catch (RuntimeException) {
    echo "Missing classified route refused\n";
}
$kernel->shutdown();
PHP, dirname(__DIR__, 4) . '/bin/build-out-conformance/module-services']);
        self::assertStringContainsString('POST | /api/contact | Contact message and reply address | offered', $output);
        self::assertStringContainsString('POST | /api/contact/attachments | Contact attachment upload | offered', $output);
        self::assertStringContainsString('POST | /api/newsletter/subscribe | New newsletter signup | disabled', $output);
        self::assertStringContainsString('GET | /api/newsletter/lists | Newsletter list discovery (no intake) | disabled', $output);
        self::assertStringContainsString('POST | /api/newsletter/preferences | Existing subscriber preferences | retained privacy duty', $output);
        self::assertStringContainsString('POST | /newsletter/unsubscribe/{token} | One-click subscriber withdrawal | retained privacy duty', $output);
        self::assertStringContainsString('POST | /api/password/forgot | Password recovery address | offered', $output);
        self::assertStringContainsString('POST | /api/account/register | Customer registration address and name | disabled', $output);
        self::assertStringContainsString('POST | /api/account/email/{entry}/confirm | Existing email-change confirmation | retained privacy duty', $output);
        self::assertStringContainsString('Missing classified route refused', $output);

        foreach (['POST', 'PUT', 'PATCH', 'DELETE'] as $method) {
            self::assertStringContainsString($method . ' | /api/project/intake | Unclassified route: review personal-data handling and access | review required', $output);
        }

        foreach (['GET', 'HEAD'] as $method) {
            self::assertStringContainsString($method . ' | /project/lookup | Unclassified route: review personal-data handling and access | review required', $output);
        }
        self::assertStringContainsString('ANY | /project/any-method | Unclassified route: review personal-data handling and access | review required', $output);
        // Keep the endpoint classification and require review of every ambiguous handler, including the original.
        self::assertSame(4, substr_count($output, 'POST | /api/newsletter/subscribe |'));

        foreach (['project_duplicate', 'project_format_duplicate'] as $name) {
            self::assertStringContainsString('POST | /api/newsletter/subscribe | Ambiguous route ' . $name . ': review personal-data handling and access | review required', $output);
        }

        foreach (['GET', 'HEAD'] as $method) {
            self::assertSame(3, substr_count($output, $method . ' | /api/newsletter/lists |'));
            self::assertStringContainsString($method . ' | /api/newsletter/lists | Ambiguous route project_list_duplicate: review personal-data handling and access | review required', $output);
        }
        self::assertStringNotContainsString('sqlite:', $output);
    }

    public function testTheReportingOnlyDevKernelResolvesTheRealPortsWithoutANewsletterOffer(): void
    {
        $directory = dirname(__DIR__, 3) . '/var/public-data-report-' . bin2hex(random_bytes(6));
        $filesystem = new Filesystem();
        $filesystem->mkdir($directory, 0o700);
        $database = 'sqlite:///' . $directory . '/report.sqlite';

        try {
            $this->runPhp(['bin/console', 'doctrine:migrations:migrate', '--no-interaction'], $database);
            $this->runPhp(['bin/console', 'app:seed'], $database);
            $output = $this->runPhp([dirname(__DIR__, 4) . '/bin/build-out-conformance/public-data-endpoints.php'], $database);
            self::assertStringContainsString('METHOD | ROUTE TEMPLATE | PURPOSE | EFFECTIVE STATE', $output);
            self::assertStringContainsString('POST | /api/newsletter/subscribe | New newsletter signup | disabled', $output);
            self::assertStringNotContainsString('sqlite:', $output);
        } finally {
            $filesystem->remove($directory);
        }
    }

    /** @param list<string> $arguments */
    private function runPhp(array $arguments, string $database = 'sqlite:///:memory:'): string
    {
        $root = dirname(__DIR__, 4);
        $process = new Process([\PHP_BINARY, ...$arguments], $root . '/backend', [
            'T_ROOT'       => $root,
            'CONF'         => $root . '/bin/build-out-conformance',
            'APP_ENV'      => 'dev',
            'APP_DEBUG'    => '0',
            'DB'           => 'sqlite',
            'APP_SECRET'   => 'conformance-test-secret',
            'DATABASE_URL' => $database,
        ], timeout: 120);
        $process->run();
        self::assertSame(0, $process->getExitCode(), $process->getErrorOutput());

        return $process->getOutput();
    }
}
