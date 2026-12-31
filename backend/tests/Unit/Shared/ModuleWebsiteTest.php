<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Shared\Module\StarterModule;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class ModuleWebsiteTest extends TestCase
{
    public function testOnlyPublicModulesAppearInWebsiteOrder(): void
    {
        self::assertFalse(new StarterModule('Example', 'optional', [], [], [])->public);
        self::assertSame(['newsletter', 'statistics', 'contact', 'blog', 'customers', 'comments'], ModuleRegistry::publicIds());
    }

    public function testOnlyCommentsRequirePrivacyConfirmation(): void
    {
        foreach (ModuleRegistry::all() as $id => $module) {
            self::assertSame('comments' === $id, $module->requiresPrivacyConfirmation, $id);
        }
    }

    public function testOnlyCommentsRestrictTheContentModel(): void
    {
        foreach (ModuleRegistry::all() as $id => $module) {
            self::assertSame('comments' === $id ? ['v4'] : null, $module->contentModels, $id);
        }
    }
}
