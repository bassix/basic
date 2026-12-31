<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared\Api;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Post;
use ApiPlatform\Metadata\Resource\Factory\ResourceMetadataCollectionFactoryInterface;
use ApiPlatform\Metadata\Resource\ResourceMetadataCollection;
use App\Core\Shared\Module\Availability;
use App\Core\Shared\Presentation\Api\AvailableOperations;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** One owner per endpoint that depends on the availability of a module (plan 31, R-31-106; #2506 INV-7). */
#[Group('critical')]
final class AvailableOperationsTest extends TestCase
{
    public function testOnlyTheOperationsOfTheInstalledModeRemain(): void
    {
        foreach ([[true, ['always', 'with']], [false, ['always', 'without']]] as [$available, $expected]) {
            $collection = $this->filter($available)->create('Mixed');
            self::assertCount(1, $collection);
            self::assertSame($expected, array_keys(iterator_to_array($collection[0]?->getOperations() ?? [])));
        }
    }

    public function testAResourceWithoutARemainingOperationDisappearsAndAnUnmarkedOneIsUntouched(): void
    {
        self::assertCount(0, $this->filter(false)->create('OnlyWith'));
        self::assertCount(1, $this->filter(true)->create('OnlyWith'));
        self::assertEquals($this->inner()->create('Plain'), $this->filter(true)->create('Plain'));
    }

    public function testACollectionThatLosesNothingIsTheOneOfTheInnerFactory(): void
    {
        $collection = new ResourceMetadataCollection('Kept', [new ApiResource(operations: ['always' => new Get(), 'with' => new Post(extraProperties: [Availability::KEY => ['shop', true]])])]);
        $inner = self::createStub(ResourceMetadataCollectionFactoryInterface::class);
        $inner->method('create')->willReturn($collection);

        self::assertSame($collection, new AvailableOperations($inner, ['shop' => ['available' => true]])->create('Kept'));
        self::assertNotSame($collection, new AvailableOperations($inner, ['shop' => ['available' => false]])->create('Kept'));
    }

    public function testAMalformedConditionOrAnUnknownModuleStopsTheBuild(): void
    {
        foreach (['Malformed', 'Unknown'] as $class) {
            try {
                $this->filter(true)->create($class);
                self::fail($class);
            } catch (\LogicException $failure) {
                self::assertStringContainsString('Unknown' === $class ? 'unknown module' : 'availability', $failure->getMessage());
            }
        }
    }

    private function filter(bool $available): AvailableOperations
    {
        return new AvailableOperations($this->inner(), ['shop' => ['available' => $available]]);
    }

    private function inner(): ResourceMetadataCollectionFactoryInterface
    {
        return new class() implements ResourceMetadataCollectionFactoryInterface {
            public function create(string $resourceClass): ResourceMetadataCollection
            {
                $with = [Availability::KEY => ['shop', true]];
                $without = [Availability::KEY => ['shop', false]];
                $operations = match ($resourceClass) {
                    'Mixed'     => ['always' => new Get(), 'with' => new Post(extraProperties: $with), 'without' => new Post(extraProperties: $without)],
                    'OnlyWith'  => ['with' => new Get(extraProperties: $with)],
                    'Malformed' => ['bad' => new Get(extraProperties: [Availability::KEY => 'shop'])],
                    'Unknown'   => ['bad' => new Get(extraProperties: [Availability::KEY => ['warehouse', true]])],
                    default     => ['always' => new Get()],
                };

                return new ResourceMetadataCollection($resourceClass, [new ApiResource(operations: $operations)]);
            }
        };
    }
}
