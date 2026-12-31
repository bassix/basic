<?php

declare(strict_types=1);

namespace App\Tests\Unit\Comment;

use App\Core\Comment\Infrastructure\GetCommentRules;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleSettings;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\SiteSetup;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use App\Core\Site\Application\CommentRules;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;

#[Group('critical')]
final class GetCommentRulesTest extends TestCase
{
    public function testNoSiteSettingsMeansNoRulesEvenWithModuleValues(): void
    {
        self::assertNull($this->rules(false));
    }

    public function testInactiveCustomersDisableOnlyTheCustomerRestriction(): void
    {
        self::assertEquals(new CommentRules(false, false, false), $this->rules(true));
    }

    public function testActiveCustomersRequireAnExplicitBooleanTrueForTheRestriction(): void
    {
        self::assertEquals(new CommentRules(false, true, false), $this->rules(true, true));
        self::assertEquals(new CommentRules(false, false, false), $this->rules(true, true, 'false'));
    }

    private function rules(bool $configured, bool $customersActive = false, bool|string $customersOnly = true): ?CommentRules
    {
        $setup = self::createStub(SiteSetup::class);
        $setup->method('hasSettings')->willReturn($configured);
        $settings = self::createStub(ModuleSettings::class);
        $settings->method('read')->willReturnMap([['comments', ['defaultOpen' => false, 'customersOnly' => $customersOnly, 'notifyOperator' => false]]]);
        $states = self::createStub(ModuleStates::class);
        $states->method('active')->willReturn($customersActive);
        $definitions = ModuleManifest::load(__DIR__ . '/../../../config/modules.yaml', __FILE__ . '.absent');
        $reader = new GetCommentRules($settings, new ModuleGate($definitions, $states, new NullLogger()), $setup);

        return $reader();
    }
}
