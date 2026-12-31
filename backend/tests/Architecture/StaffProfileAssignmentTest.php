<?php

declare(strict_types=1);

namespace App\Tests\Architecture;

use PHPUnit\Framework\TestCase;
use Symfony\Component\Finder\Finder;

/** Web profile assignment belongs to staff access/invitations; existing console provisioning stays explicit. */
final class StaffProfileAssignmentTest extends TestCase
{
    public function testNoOtherProductionCodePathAssignsStaffProfiles(): void
    {
        $root = \dirname(__DIR__, 2) . '/src';
        $callers = [];

        foreach (new Finder()->files()->name('*.php')->in($root) as $file) {
            $source = $file->getContents();

            if (!str_contains($source, 'use App\\Core\\Identity\\Domain\\User;')) {
                continue;
            }

            if (1 === preg_match('/User::(?:active|pending)\s*\(|->assign\s*\(/', $source)) {
                $callers[] = $file->getRelativePathname();
            }
        }
        sort($callers);
        self::assertSame([
            'Core/Identity/Application/CreateAdmin.php',
            'Core/Identity/Application/EnsureStaffAccount.php',
            'Core/Identity/Application/StaffAccess.php',
            'Core/Identity/Application/StaffInvitations.php',
        ], $callers);
    }
}
