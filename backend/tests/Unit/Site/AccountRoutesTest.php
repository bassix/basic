<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Shared\Application\AccountRoutes;
use App\Core\Site\Application\PageRoutes;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class AccountRoutesTest extends TestCase
{
    public function testTheBackendMailTargetsMatchTheWebsiteTableAndEveryRootIsReserved(): void
    {
        $source = file_get_contents(\dirname(__DIR__, 4) . '/frontend/libs/core/i18n/src/legal-slugs.ts');
        self::assertIsString($source);

        self::assertSame(1, preg_match('/const ACCOUNT_ROOTS: PageSlugs = \{([^}]+)\}/s', $source, $roots));

        foreach (AccountRoutes::TASKS as $task => $slugs) {
            self::assertSame(1, preg_match("/'account\/" . $task . "': accountTask\(\{([^}]+)\}/s", $source, $match));

            foreach ($slugs as $locale => $slug) {
                $root = AccountRoutes::ROOTS[$locale];
                self::assertContains($root, PageRoutes::RESERVED);
                self::assertStringContainsString($locale . ": '" . $root . "'", $roots[1] ?? throw new \LogicException('Missing account roots.'));
                self::assertStringContainsString(
                    $locale . ": '" . $slug . "'",
                    $match[1] ?? throw new \LogicException('Missing account slug table.')
                );
                self::assertSame('/' . $locale . '/' . $root . '/' . $slug, AccountRoutes::path($locale, $task));
            }
        }
    }
}
