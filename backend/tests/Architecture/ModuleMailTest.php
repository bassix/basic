<?php

declare(strict_types=1);

namespace App\Tests\Architecture;

use App\Core\Mail\Application\BusinessMailKinds;
use App\Core\Mail\Application\MailPreviews;
use App\Core\Shared\Module\ModuleRegistry;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class ModuleMailTest extends TestCase
{
    public function testEveryTemplateHasOneOwnerAndBothFormatsInEveryLocale(): void
    {
        $root = \dirname(__DIR__, 2) . '/templates/core/mail/';
        $owners = [];

        foreach (ModuleRegistry::all() as $module) {
            foreach ($module->mailKinds as $kind) {
                self::assertArrayNotHasKey($kind, $owners);
                $owners[$kind] = strtolower($module->context);
            }
        }
        self::assertEqualsCanonicalizing(array_keys($owners), BusinessMailKinds::filters());
        self::assertEqualsCanonicalizing([...MailPreviews::TEMPLATES, 'system-notice'], array_keys($owners));

        foreach (MailPreviews::TEMPLATES as $kind) {
            $stem = $owners[$kind] . '/' . $kind;
            self::assertSame($stem, BusinessMailKinds::templateStem($kind));

            foreach (MailPreviews::LOCALES as $locale) {
                foreach (['html', 'txt'] as $format) {
                    $leaf = ".$locale.$format.twig";
                    self::assertFileExists($root . $stem . $leaf);
                    self::assertFileDoesNotExist($root . $kind . $leaf);
                }
            }
        }
    }

    public function testUnknownOrMixedInvalidScopesFailClosed(): void
    {
        self::assertSame([], BusinessMailKinds::groups(BusinessMailKinds::forScope('mail.status.read.unknown')));
        self::assertSame([], BusinessMailKinds::forScope('mail.status.read.service,admin'));
        self::assertSame([], BusinessMailKinds::forScope(''));
    }

    public function testStatusPermissionsRevealOnlyTheDeclaringModulesMail(): void
    {
        $permissions = BusinessMailKinds::statusMail();

        foreach (ModuleRegistry::all() as $module) {
            foreach ($module->statusMail as $permission => $kinds) {
                self::assertArrayHasKey($permission, $permissions, $module->id);
                self::assertSame([], array_diff($kinds, $module->mailKinds), $module->id);
            }
        }
    }
}
