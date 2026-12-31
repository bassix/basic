<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Domain\EmailAddress;
use App\Core\Shared\Domain\InvalidEmailAddress;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Process\Process;

/**
 * The address moved from Identity to Shared with #2506; code of a build-out keeps the old names until v4.0.
 *
 * PHP asks no autoloader for a `catch`, an `instanceof` or a parameter type. So the build-out code below runs in a
 * process of its own, where no other test has loaded a class before, and it is text: the static analysis of this
 * repository does not know the old names any more.
 */
#[Group('critical')]
final class EmailAddressAliasesTest extends TestCase
{
    private const string LEGACY = 'App\Core\Identity\Domain\EmailAddress';

    private const string LEGACY_REFUSAL = 'App\Core\Identity\Domain\InvalidEmailAddress';

    /** The starter creates the address under its new name; the build-out only receives and catches. */
    private const string RECEIVES = <<<'PHP'
        require $argv[1];

        function label(\App\Core\Identity\Domain\EmailAddress $address): string
        {
            return $address->value;
        }

        echo label(\App\Core\Shared\Domain\EmailAddress::fromString(' Carla@Example.org ')), "\n";

        try {
            \App\Core\Shared\Domain\EmailAddress::fromString('no address');
        } catch (\App\Core\Identity\Domain\InvalidEmailAddress $refused) {
            echo $refused instanceof \App\Core\Identity\Domain\InvalidEmailAddress ? 'caught' : 'missed', "\n";
        }
        PHP;

    /** The build-out asks for the old name first, so the autoloader opens the file under Identity. */
    private const string CREATES = <<<'PHP'
        require $argv[1];

        echo \App\Core\Identity\Domain\EmailAddress::fromString(' Carla@Example.org ')->value, "\n";

        try {
            \App\Core\Identity\Domain\EmailAddress::fromString('no address');
        } catch (\App\Core\Identity\Domain\InvalidEmailAddress) {
            echo 'caught', "\n";
        }
        PHP;

    public function testBuildOutNamesResolveToSharedUntilVersionFour(): void
    {
        $this->assertAlias(self::LEGACY, EmailAddress::class);
        $this->assertAlias(self::LEGACY_REFUSAL, InvalidEmailAddress::class);
    }

    #[DataProvider('buildOutCode')]
    public function testCodeWrittenAgainstTheOldNamesStillWorks(string $code): void
    {
        $process = new Process([\PHP_BINARY, '-r', $code, '--', \dirname(__DIR__, 3) . '/vendor/autoload.php']);
        $process->run();

        self::assertSame("carla@example.org\ncaught\n", $process->getOutput(), $process->getErrorOutput());
        self::assertSame(0, $process->getExitCode());
    }

    /** @return iterable<string, array{string}> */
    public static function buildOutCode(): iterable
    {
        yield 'a type and a catch of the old names, the address made under the new name' => [self::RECEIVES];

        yield 'the address made under the old name' => [self::CREATES];
    }

    /** The old name arrives as a plain string: the static analysis knows no class of that name and must not resolve it. */
    private function assertAlias(string $legacy, string $current): void
    {
        self::assertTrue(class_exists($legacy));
        self::assertSame($current, new \ReflectionClass($legacy)->getName());
    }
}
