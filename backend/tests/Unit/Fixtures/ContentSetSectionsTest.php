<?php

declare(strict_types=1);

namespace App\Tests\Unit\Fixtures;

use App\Core\Fixtures\ContentSetSections;
use App\Core\Shared\Application\ContentSetSection;
use App\Core\Shared\Application\SetContext;
use App\Core\Shared\Application\SetData;
use App\Core\Shared\Module\ModuleCollection;
use App\Core\Shared\Module\ModuleProvider;
use App\Core\Shared\Module\StarterModule;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class ContentSetSectionsTest extends TestCase
{
    public function testDependencyOrderAndKeyTieBreakAreReversedForPruning(): void
    {
        $calls = [];
        $sections = [];

        foreach (['b' => 10, 'a' => 10, 'c' => 1] as $key => $order) {
            $section = self::createStub(TestSection::class);
            $section->method('key')->willReturn($key);
            $section->method('order')->willReturn($order);

            foreach (['validate', 'load', 'prune'] as $method) {
                $section->method($method)->willReturnCallback(static function (SetData $data, SetContext $ctx) use (&$calls, $method, $key): void {
                    self::assertInstanceOf(TestPart::class, $data);
                    self::assertSame($key, $data->id);
                    self::assertSame('asset-id', $ctx->media('photo'));
                    self::assertSame('page-id', $ctx->page('home'));
                    $calls[] = $method . '-' . $key;
                });
            }
            $sections[] = $section;
        }
        $registry = new ContentSetSections($sections, $this->modules());
        $ctx = new SetContext('test', 'activity', new \DateTimeImmutable('@0'), static fn (string $kind, string $key): string => $kind . $key, ['photo' => 'asset-id'], ['home' => 'page-id']);

        foreach (['validate', 'load', 'prune'] as $method) {
            $registry->run($method, ['b' => new TestPart('b'), 'a' => new TestPart('a'), 'c' => new TestPart('c')], $ctx);
        }
        self::assertSame(['validate-c', 'validate-a', 'validate-b', 'load-c', 'load-a', 'load-b', 'prune-b', 'prune-a', 'prune-c'], $calls);

        foreach ([$ctx->media(...), $ctx->page(...)] as $lookup) {
            try {
                $lookup('missing');
                self::fail('Unplanned reference accepted.');
            } catch (\InvalidArgumentException $error) {
                self::assertStringContainsString('Unknown set', $error->getMessage());
            }
        }
    }

    public function testDuplicateKeysFailBeforeAnySectionRuns(): void
    {
        $section = self::createStub(TestSection::class);
        $section->method('key')->willReturn('a');
        $this->expectException(\LogicException::class);
        $this->expectExceptionMessageMatches('/duplicate/');
        new ContentSetSections([$section, $section], $this->modules());
    }

    public function testUndeclaredHandlerFailsWhenBuildingTheDispatcher(): void
    {
        $section = self::createStub(TestSection::class);
        $section->method('key')->willReturn('undeclared');
        $this->expectException(\LogicException::class);
        $this->expectExceptionMessageMatches('/^Undeclared content-set handler: undeclared$/D');
        new ContentSetSections([$section], $this->modules());
    }

    public function testInvalidPartsFailBeforeTheFirstWrite(): void
    {
        $section = self::createMock(TestSection::class);
        $section->method('key')->willReturn('a');
        $section->expects(self::never())->method('load');
        $registry = new ContentSetSections([$section], $this->modules());
        $ctx = new SetContext('test', SetContext::ACTIVITY, new \DateTimeImmutable('@0'), static fn (): string => '');

        foreach (['typo' => new TestPart('b'), '' => new TestPart('b'), 'b' => self::createStub(SetData::class)] as $key => $invalid) {
            try {
                $registry->run('load', ['a' => new TestPart('a'), $key => $invalid], $ctx);
                self::fail('Invalid part accepted.');
            } catch (\LogicException $error) {
                self::assertStringContainsString('content-set', $error->getMessage());
            }
        }
    }

    private function modules(): ModuleCollection
    {
        $providers = [];

        foreach (['a', 'b', 'c'] as $id) {
            $provider = self::createStub(ModuleProvider::class);
            $provider->method('module')->willReturn(new StarterModule($id, 'optional', [], [], [], id: $id, contentSetSection: TestSection::class));
            $providers[] = $provider;
        }

        return new ModuleCollection($providers);
    }
}

final readonly class TestPart implements SetData
{
    public function __construct(public string $id)
    {
    }
}

abstract class TestSection implements ContentSetSection
{
    public static function accepts(SetData $data, string $phase): bool
    {
        return $data instanceof TestPart;
    }
}
