<?php

declare(strict_types=1);

namespace App\Tests\Unit\Content;

use App\Core\Content\Application\Blocks\AbstractBlockType;
use App\Core\Content\Application\Blocks\BlockType;
use App\Core\Content\Domain\BlockField;
use App\Core\Content\Domain\BlockFieldKind;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class BlockAliasesTest extends TestCase
{
    public function testBuildOutNamesResolveToContentUntilVersionFour(): void
    {
        foreach ([
            'App\Core\Blog\Application\Blocks\AbstractBlockType' => AbstractBlockType::class,
            'App\Core\Blog\Application\Blocks\BlockType'         => BlockType::class,
            'App\Core\Blog\Domain\BlockField'                    => BlockField::class,
            'App\Core\Blog\Domain\BlockFieldKind'                => BlockFieldKind::class,
        ] as $legacy => $current) {
            $this->assertAlias($legacy, $current);
        }
    }

    private function assertAlias(string $legacy, string $current): void
    {
        self::assertTrue(class_exists($legacy) || interface_exists($legacy));
        self::assertSame($current, new \ReflectionClass($legacy)->getName());
    }
}
