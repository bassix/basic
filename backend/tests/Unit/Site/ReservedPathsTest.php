<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Site\Application\PageRoutes;
use App\Core\Site\Application\ReservedPaths;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\NavigationEntry;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class ReservedPathsTest extends TestCase
{
    /** @return iterable<string, array{array<array-key, mixed>}> */
    public static function invalidParameters(): iterable
    {
        foreach ([[''], ['Upper'], ['two/segments'], [' space'], ['a_b'], ['é'], [42], [null], ['named' => 'path'], [str_repeat('a', 161)]] as $index => $paths) {
            yield (string) $index => [$paths];
        }
    }

    /** @param array<array-key, mixed> $paths */
    #[DataProvider('invalidParameters')]
    public function testInvalidConfigurationFailsClearly(array $paths): void
    {
        $this->expectException(\InvalidArgumentException::class);
        $this->expectExceptionMessageMatches('/app\.pages\.reserved_paths/');
        new ReservedPaths($paths);
    }

    public function testTopicReservationsAreExactLocalizedAndSwitchable(): void
    {
        $topics = ['en' => ['about/modules'], 'de' => ['ueber/module']];
        $enabled = new ReservedPaths(presentation: true, topics: $topics);
        self::assertTrue($enabled->contains('about/modules', 'en'));
        self::assertTrue($enabled->contains('ueber/module', 'de'));
        self::assertFalse($enabled->contains('about/modules', 'de'));
        self::assertFalse($enabled->contains('about', 'en'));
        self::assertFalse($enabled->contains('about/team', 'en'));
        self::assertFalse($enabled->contains('about/modules/team', 'en'));
        self::assertFalse(new ReservedPaths(topics: $topics)->contains('about/modules', 'en'));
    }

    /** @return iterable<string, array{string}> */
    public static function reservedShapes(): iterable
    {
        foreach (['account', 'konto', 'compte', 'cuenta', 'konto/child', 'my-account', 'mein-konto', 'mon-compte', 'mi-cuenta', 'mio-account', 'mijn-account', 'moje-konto', 'newsletter/confirm/welcome', 'newsletter/unsubscribe/welcome', 'newsletter/preferences/welcome', 'contact/thanks', 'kontakt/danke', 'kontakt/dziekujemy', 'contact/merci', 'contacto/gracias', 'contact/bedankt', 'contatti/grazie', 'project-reserved/entry'] as $path) {
            yield $path => [$path];
        }
    }

    #[DataProvider('reservedShapes')]
    public function testTheSharedProjectorReportsReservedNestedShapes(string $path): void
    {
        $nodes = $entries = $owners = [];
        $parent = null;

        foreach (explode('/', $path) as $index => $segment) {
            $id = sprintf('00000000-0000-4000-8000-%012d', $index + 1);
            $pageId = sprintf('00000000-0000-4000-8000-%012d', $index + 10);
            $nodes[] = ['id' => $id, 'parent' => $parent];
            $owners[$id] = new ManagedPage($pageId, $id, 'listing', ['en' => $segment], ['en' => ['slug' => $segment, 'automatic' => false]], null);
            $entries[$id] = new NavigationEntry($id, ['en' => $segment], 'managed', $pageId);
            $parent = $id;
        }
        $projection = PageRoutes::project([['id' => 'nav:main', 'nodes' => $nodes, 'entries' => $entries]], $owners, new ReservedPaths(['project-reserved']));
        $conflict = array_last($projection['conflicts']);
        self::assertNotNull($conflict);
        self::assertSame($path, $conflict['path']);
        self::assertSame('reserved', $conflict['reason']);
    }
}
