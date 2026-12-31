<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Application\OperatorFooterSnapshot;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class OperatorFooterSnapshotTest extends TestCase
{
    public function testTheVersionedSnapshotSurvivesJsonAndBuildsOnlyContactLinks(): void
    {
        $footer = new OperatorFooterSnapshot(['en' => ['Example Ltd', 'Meßweg 7']], ['email' => 'public@example.org', 'phone' => '+49 (221) 123', 'mobile' => '0049 171 456', 'whatsapp' => '0049 171 789', 'website' => 'https://example.org']);
        $data = json_decode(json_encode($footer->toArray(), \JSON_THROW_ON_ERROR), true, flags: \JSON_THROW_ON_ERROR);
        self::assertIsArray($data);
        self::assertSame(2, $data['version']);
        $copy = OperatorFooterSnapshot::fromArray($data);
        self::assertEquals($footer, $copy);
        self::assertSame(['Example Ltd', 'Meßweg 7'], $copy->view('en')['lines']);
        self::assertSame(['mailto:public@example.org', 'tel:+49221123', 'tel:+49171456', 'https://wa.me/49171789', 'https://example.org'], array_column($copy->view('en')['contacts'], 'href'));
    }

    public function testTelephoneValuesWithoutDigitsProduceNeitherLinksNorRows(): void
    {
        foreach (['unavailable', '+ () -', '++', 'extension only', '00', '00+'] as $value) {
            $footer = new OperatorFooterSnapshot(['en' => ['Example Ltd']], ['phone' => $value, 'mobile' => $value, 'whatsapp' => $value]);

            self::assertSame(['lines' => ['Example Ltd'], 'contacts' => [], 'details' => [], 'links' => []], $footer->view('en'));
        }
    }

    /** @return iterable<string, array{array<string, mixed>}> */
    public static function invalidSnapshots(): iterable
    {
        yield 'unknown version' => [['version' => 3, 'lines' => [], 'contacts' => []]];

        yield 'missing version' => [['lines' => [], 'contacts' => []]];

        yield 'empty line' => [['version' => 1, 'lines' => ['en' => [' ']], 'contacts' => []]];

        yield 'nonstring line' => [['version' => 1, 'lines' => ['en' => [42]], 'contacts' => []]];

        yield 'internal key' => [['version' => 1, 'lines' => [], 'contacts' => ['fromAddress' => 'internal@example.org']]];

        yield 'insecure website' => [['version' => 1, 'lines' => [], 'contacts' => ['website' => 'http://example.org']]];

        yield 'script website' => [['version' => 1, 'lines' => [], 'contacts' => ['website' => 'javascript:alert(1)']]];
    }

    /** @param array<string, mixed> $data */
    #[DataProvider('invalidSnapshots')]
    public function testInvalidOrUnversionedFooterDataIsRefused(array $data): void
    {
        $this->expectException(\InvalidArgumentException::class);
        OperatorFooterSnapshot::fromArray($data);
    }

    public function testVersionTwoFreezesLegalDetailsAndLocalizedUrlsThroughJson(): void
    {
        $snapshot = new OperatorFooterSnapshot(['en' => ['Example GmbH']], [], ['representatives' => 'Alex Example', 'vatId' => 'DE-EXAMPLE'], ['en/legalNotice' => 'https://example.com/en/legal-notice', 'de/privacy' => 'https://example.com/de/privacy']);
        $data = json_decode(json_encode($snapshot->toArray(), \JSON_THROW_ON_ERROR), true, flags: \JSON_THROW_ON_ERROR);
        self::assertIsArray($data);
        $copy = OperatorFooterSnapshot::fromArray($data);

        self::assertEquals($snapshot, $copy);
        self::assertSame(2, $data['version']);
        self::assertSame(['legalNotice' => 'https://example.com/en/legal-notice'], $copy->view('en')['links']);
        self::assertSame(['privacy' => 'https://example.com/de/privacy'], $copy->view('de')['links']);
        self::assertSame([], $copy->view('fr')['links']);
    }

    public function testVersionOneQueuedFootersStillRenderWithoutInventedLegalData(): void
    {
        $copy = OperatorFooterSnapshot::fromArray(['version' => 1, 'lines' => ['en' => ['Old company']], 'contacts' => ['email' => 'old@example.com']]);

        self::assertSame(['Old company'], $copy->view('en')['lines']);
        self::assertSame('old@example.com', $copy->view('en')['contacts']['email']['value']);
        self::assertSame([], $copy->details);
        self::assertSame([], $copy->links);
    }

    /** @return iterable<string, array{array<string, mixed>}> */
    public static function invalidPayloads(): iterable
    {
        yield 'future version' => [['version' => 3]];

        yield 'private detail' => [['details' => ['fromAddress' => 'private@example.invalid']]];

        yield 'empty detail' => [['details' => ['vatId' => ' ']]];

        yield 'non-string detail' => [['details' => ['seat' => []]]];

        yield 'non-array details' => [['details' => 'invalid']];

        yield 'non-array links' => [['links' => 'invalid']];

        yield 'wrong page' => [['links' => ['en/reset' => 'https://example.com/reset']]];

        yield 'executable URL' => [['links' => ['en/privacy' => 'javascript:alert(1)']]];

        yield 'unencrypted URL' => [['links' => ['en/privacy' => 'http://example.com/privacy']]];

        yield 'credential URL' => [['links' => ['en/privacy' => 'https://private:password@example.com/privacy']]];

        yield 'attribute injection' => [['links' => ['en/privacy' => 'https://example.com/" onmouseover="alert(1)']]];
    }

    /** @param array<string, mixed> $invalid */
    #[DataProvider('invalidPayloads')]
    public function testInvalidLegalPayloadsAreRejected(array $invalid): void
    {
        $this->expectException(\InvalidArgumentException::class);
        OperatorFooterSnapshot::fromArray($invalid + ['version' => 2, 'lines' => ['en' => ['Example']], 'contacts' => []]);
    }
}
