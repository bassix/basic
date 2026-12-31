<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Application\LocalizedValues;
use App\Core\Shared\Application\SiteLanguages;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class LocalizedValuesTest extends TestCase
{
    public function testEnabledValuesReplaceAndDisabledValuesRetainTheirStoredOrder(): void
    {
        $values = new LocalizedValues(new SiteLanguages(['en', 'de']));
        $stored = ['pl' => ['slug' => 'polski', 'automatic' => false], 'de' => 'Removed', 'es' => 'Original'];
        $incoming = ['es' => '', 'en' => 'Edited', 'pl' => ['automatic' => false, 'slug' => null], 'it' => []];
        $result = $values->reconcile($stored, $incoming);
        self::assertSame(['pl' => $stored['pl'], 'es' => 'Original', 'en' => 'Edited'], $result['effective']);
        self::assertSame(['pl', 'es'], $result['kept']);
        self::assertSame([], $result['refused']);
    }

    public function testUpdateInPlaceAndAppendInRequestOrder(): void
    {
        $values = new LocalizedValues(new SiteLanguages(['en', 'de', 'fr', 'nl', 'it']));
        $stored = ['en' => 'English', 'pl' => 'Polish', 'de' => 'German'];
        self::assertSame($stored, $values->map($stored, ['de' => 'German', 'en' => 'English'], 'labels'));
        self::assertSame(
            ['en' => 'Edited', 'pl' => 'Polish', 'it' => 'Italian', 'fr' => 'French'],
            $values->map($stored, ['it' => 'Italian', 'en' => 'Edited', 'fr' => 'French'], 'labels'),
        );
    }

    public function testReportsAllRefusalsWithoutCoercingFalseOrZeroToEmpty(): void
    {
        $values = new LocalizedValues(new SiteLanguages(['en']));
        $stored = ['pl' => ['automatic' => true], 'es' => '0'];
        $result = $values->reconcile($stored, ['es' => 0, 'pl' => ['automatic' => false], 'fr' => 'New', 'xx' => null]);
        self::assertSame($stored, $result['effective']);
        self::assertSame(['es', 'pl', 'fr', 'xx'], $result['refused']);
    }

    public function testRowsKeepIdentityAndRejectDuplicateLanguages(): void
    {
        $values = new LocalizedValues(new SiteLanguages(['en']));
        $stored = (object) ['id' => 'stable', 'locale' => 'es', 'title' => 'Title'];
        $echo = ['locale' => 'es', 'title' => 'Title'];
        $edit = ['locale' => 'en', 'title' => 'Edited'];
        self::assertSame([[$edit], [$stored]], $values->rows([$stored], [$echo, $edit], ['title']));
        $this->expectException(\InvalidArgumentException::class);
        $values->rows([$stored], [$echo, $echo], ['title']);
    }

    public function testHiddenRowCannotSupplyInternalFields(): void
    {
        $values = new LocalizedValues(new SiteLanguages(['en']));
        $stored = (object) ['id' => 'stable', 'locale' => 'es', 'title' => 'Title'];
        $this->expectException(\InvalidArgumentException::class);
        $values->rows([$stored], [['locale' => 'es', 'id' => 'stable']], ['title']);
    }
}
