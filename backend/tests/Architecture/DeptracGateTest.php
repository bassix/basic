<?php

declare(strict_types=1);

namespace App\Tests\Architecture;

use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * Proves the architecture gate (issue #507, ARCH-02): the real `deptrac.yaml` is run against throwaway source trees
 * written to the temp directory, so no fixture lives in production code. Every violating tree must fail with the named
 * rule; the allowed tree (intended vendor imports, the listed exceptions and a named cross-context edge) must pass.
 */
final class DeptracGateTest extends TestCase
{
    /** @return iterable<string, array{string, string}> */
    public static function violations(): iterable
    {
        yield 'Identity cannot call Contact cleanup directly' => [
            'Identity/Application/Offender.php', 'use App\Core\Contact\Application\ForgetContactStaff;',
        ];

        yield 'Identity infrastructure cannot implement a Contact port' => [
            'Identity/Infrastructure/Offender.php', 'use App\Core\Contact\Application\ContactStaffDirectory;',
        ];

        yield 'Contact cannot read private Identity accounts' => [
            'Contact/Infrastructure/Offender.php', 'use App\Core\Identity\Application\Users;',
        ];

        yield 'Contact cannot read private Site rules' => [
            'Contact/Application/Offender.php', 'use App\Core\Site\Application\ContactRules;',
        ];

        yield 'Domain imports a framework class' => [
            'Site/Domain/Offender.php', 'use Symfony\Component\HttpFoundation\Request;',
        ];

        yield 'Domain imports a persistence class' => [
            'Site/Domain/Offender.php', 'use Doctrine\ORM\EntityManagerInterface;',
        ];

        yield 'Domain imports an unclassified vendor' => [
            'Site/Domain/Offender.php', 'use Ramsey\Uuid\Uuid;',
        ];

        yield 'Application imports an unclassified vendor' => [
            'Site/Application/Offender.php', 'use Ramsey\Uuid\Uuid;',
        ];

        yield 'Application imports a persistence class' => [
            'Site/Application/Offender.php', 'use Doctrine\ORM\EntityManagerInterface;',
        ];

        yield 'Presentation imports a persistence class' => [
            'Site/Presentation/Offender.php', 'use Doctrine\DBAL\Connection;',
        ];

        yield 'another context Domain (private entity)' => [
            'Insights/Application/Offender.php', 'use App\Core\Site\Domain\Operator;',
        ];

        yield 'another context Infrastructure (private adapter)' => [
            'Contact/Infrastructure/Offender.php', 'use App\Core\Site\Infrastructure\DoctrineSiteRepository;',
        ];

        yield 'an unnamed Application edge between contexts' => [
            'Media/Application/Offender.php', 'use App\Core\Contact\Application\SubmitContactRequest;',
        ];

        yield 'an internal Site Application class inside an allowed context pair (Contact -> Site)' => [
            'Contact/Application/Offender.php', 'use App\Core\Site\Application\OperatorRules;',
        ];

        yield 'the internal Site Mail footer builder stays behind its published port' => [
            'Identity/Application/Offender.php', 'use App\Core\Site\Application\GetOperatorMailFooter;',
        ];

        yield 'the document content check is published to Contact, the rest of Media Application is not' => [
            'Contact/Application/Offender.php', 'use App\Core\Media\Application\MediaSearchText;',
        ];

        yield 'the Site repository is internal to Site (Contact -> Site)' => [
            'Contact/Application/Offender.php', 'use App\Core\Site\Application\SiteRepository;',
        ];

        yield 'the Site repository is internal to Site (Identity -> Site)' => [
            'Identity/Application/Offender.php', 'use App\Core\Site\Application\SiteRepository;',
        ];

        yield 'the Site repository is internal to Site (Mail -> Site)' => [
            'Mail/Infrastructure/Offender.php', 'use App\Core\Site\Application\SiteRepository;',
        ];

        yield 'the Site Settings entity is internal to Site' => [
            'Contact/Presentation/Offender.php', 'use App\Core\Site\Domain\Settings;',
        ];

        yield 'a concrete Site use case stays behind its read contract (GetOperatorMailRouting)' => [
            'Identity/Application/Offender.php', 'use App\Core\Site\Application\GetOperatorMailRouting;',
        ];

        yield 'an internal Mail Application class inside an allowed context pair (Identity -> Mail)' => [
            'Identity/Application/Offender.php', 'use App\Core\Mail\Application\MailBudgetUnavailable;',
        ];

        yield 'Mail cannot depend on the Newsletter hold entity' => [
            'Mail/Infrastructure/Offender.php', 'use App\Core\Newsletter\Domain\NewsletterHold;',
        ];

        yield 'Mail cannot reach the Newsletter adapter directly' => [
            'Mail/Application/Offender.php', 'use App\Core\Newsletter\Application\NewsletterMailPolicy;',
        ];

        yield 'Newsletter persistence cannot import the Mail hold contract directly' => [
            'Newsletter/Infrastructure/Offender.php', 'use App\Core\Mail\Application\BulkMailHolds;',
        ];

        yield 'Newsletter routing privacy stays behind the published Mail tally port' => [
            'Newsletter/Application/Offender.php', 'use App\Core\Mail\Application\MailInternalRecipients;',
        ];

        yield 'Shared registry imports a concrete module definition' => [
            'Shared/Module/Offender.php', 'use App\Core\Media\Module\ModuleDefinition;',
        ];

        yield 'Shared Application imports a context Application' => [
            'Shared/Application/Offender.php', 'use App\Core\Site\Application\SiteRepository;',
        ];

        yield 'Presentation imports another context Application' => [
            'Site/Presentation/Offender.php', 'use App\Core\Mail\Application\MailDispatcher;',
        ];

        yield 'Core imports Project' => [
            'Site/Application/Offender.php', 'use App\Project\Anything;',
        ];

        yield 'Fixtures cannot import arbitrary Content infrastructure' => [
            'Fixtures/Offender.php', 'use App\Core\Content\Infrastructure\Persistence\DbalPageStore;',
        ];
    }

    #[DataProvider('violations')]
    public function testAViolatingImportFailsTheGate(string $path, string $import): void
    {
        $target = substr($import, 4, -1);
        $class = 'App\\Core\\' . str_replace('/', '\\', substr($path, 0, -4));
        $result = $this->analyse([$path => $import]);

        self::assertNotSame(0, $result['exit'], 'The gate must fail for: ' . $import);
        self::assertContains($class . ' must not depend on ' . $target, $result['violations'], 'Violations: ' . implode('; ', $result['violations']));
    }

    public function testIntendedImportsAndListedExceptionsPass(): void
    {
        $result = $this->analyse([
            'Site/Infrastructure/Allowed.php'    => 'use Doctrine\ORM\EntityManagerInterface; use Psr\Log\LoggerInterface; use Symfony\Component\Clock\ClockInterface;',
            'Site/Application/Allowed.php'       => 'use Symfony\Component\Messenger\MessageBusInterface; use Symfony\Component\Uid\Uuid; use Psr\Log\LoggerInterface;',
            'Site/Presentation/Allowed.php'      => 'use ApiPlatform\Metadata\Get; use Symfony\Component\HttpFoundation\Request;',
            'Mail/Domain/Allowed.php'            => 'use Symfony\Component\Uid\Uuid;',
            'Shared/Presentation/Allowed.php'    => 'use Doctrine\DBAL\Connection;',
            'Contact/Application/Allowed.php'    => 'use App\Core\Site\Application\OperatorMailRouting; use App\Core\Site\Application\OperatorMailFooter; use App\Core\Site\Application\SiteBrandReader; use App\Core\Site\Application\MailLimitsReader; use App\Core\Site\Application\MailRoutingReader; use App\Core\Mail\Application\MailDispatcher;',
            'Newsletter/Application/Allowed.php' => 'use App\Core\Mail\Application\MailDeliveryTally; use App\Core\Mail\Application\BulkMailPolicy; use App\Core\Mail\Application\BulkMailContent; use App\Core\Mail\Application\AggregateOutboxRows;',
            'Shared/Infrastructure/Allowed.php'  => 'use Pdo\Sqlite;',
            'Fixtures/Allowed.php'               => 'use App\Core\Content\Infrastructure\Persistence\EditorReads; use App\Core\Content\Infrastructure\Persistence\EditorInput;',
        ]);

        self::assertSame([], $result['violations']);
        self::assertSame(0, $result['exit']);
    }

    public function testTheRealSourcesPassTheSameConfiguration(): void
    {
        $result = $this->gate(\dirname(__DIR__, 2) . '/src');

        self::assertSame([], $result['violations']);
        self::assertSame(0, $result['exit']);
    }

    /**
     * @param array<string, string> $files path below src/Core => use statements; each file declares one class named by its path
     *
     * @return array{exit: int, violations: list<string>}
     */
    private function analyse(array $files): array
    {
        $root = sys_get_temp_dir() . '/deptrac-gate-' . bin2hex(random_bytes(6));

        try {
            foreach ($files as $path => $imports) {
                $namespace = 'App\\Core\\' . str_replace('/', '\\', \dirname($path));
                $class = basename($path, '.php');
                $dir = $root . '/Core/' . \dirname($path);
                self::assertTrue(mkdir($dir, 0o777, true) || is_dir($dir));
                $source = \sprintf("<?php\n\nnamespace %s;\n\n%s\n\nfinal class %s\n{\n%s}\n", $namespace, str_replace('; ', ";\n", $imports), $class, $this->uses($imports));
                self::assertNotFalse(file_put_contents($root . '/Core/' . $path, $source));
            }

            return $this->gate($root);
        } finally {
            exec('rm -rf ' . escapeshellarg($root));
        }
    }

    /** Deptrac sees a dependency only where the code uses a class, so each imported class becomes a property type. */
    private function uses(string $imports): string
    {
        preg_match_all('/use ([\w\\\\]+\\\\(\w+));/', $imports, $matches, PREG_SET_ORDER);
        $body = '';

        foreach ($matches as $i => $match) {
            $body .= \sprintf("    private ?%s \$dependency%d = null;\n", $match[2], $i);
        }

        return $body;
    }

    /** @return array{exit: int, violations: list<string>} */
    private function gate(string $sourceRoot): array
    {
        $backend = \dirname(__DIR__, 2);
        $config = file_get_contents($backend . '/deptrac.yaml');
        self::assertNotFalse($config);
        self::assertStringContainsString('- ./src', $config, 'The gate configuration must keep its source path.');

        $configFile = sys_get_temp_dir() . '/deptrac-config-' . bin2hex(random_bytes(6)) . '.yaml';
        file_put_contents($configFile, str_replace('- ./src', '- ' . $sourceRoot, $config));

        try {
            $output = [];
            exec(\sprintf(
                '%s %s analyse --config-file=%s --no-progress --no-cache --formatter=json 2>/dev/null',
                escapeshellarg(PHP_BINARY),
                escapeshellarg($backend . '/vendor/bin/deptrac'),
                escapeshellarg($configFile),
            ), $output, $exit);
        } finally {
            unlink($configFile);
        }

        $report = json_decode(implode("\n", $output), true, 512, JSON_THROW_ON_ERROR);
        self::assertIsArray($report);
        $violations = [];

        foreach ($report['files'] ?? [] as $file) {
            foreach ($file['messages'] as $message) {
                $violations[] = preg_replace('/ \(\w+ on \w+\)$/', '', $message['message']) ?? '';
            }
        }

        return ['exit' => $exit, 'violations' => array_values(array_unique($violations))];
    }
}
