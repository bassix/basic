<?php

declare(strict_types=1);

namespace App\Tests\Architecture;

use PHPUnit\Framework\TestCase;
use Symfony\Component\Finder\Finder;

final class OperationDispatchTest extends TestCase
{
    public function testStateClassesDoNotDispatchByRawPathSuffix(): void
    {
        $files = new Finder()->files()->name(['*State.php', '*Processor.php', '*Provider.php'])->in(\dirname(__DIR__, 2) . '/src');
        $violations = [];

        foreach ($files as $file) {
            if (1 === preg_match('/\bstr_ends_with\s*\([^,;]*\bgetPathInfo\s*\(/i', $file->getContents())) {
                $violations[] = $file->getRelativePathname();
            }
        }

        self::assertSame([], $violations, 'Use the matched operation to select the action.');
    }
}
