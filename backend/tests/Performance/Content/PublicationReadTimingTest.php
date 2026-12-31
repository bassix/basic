<?php

declare(strict_types=1);

namespace App\Tests\Performance\Content;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Tests\Support\PublicationReadContract;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Uid\Uuid;

/** Outside default suites: run by composer test:performance with one isolated database engine at a time. */
#[Group('performance')]
#[Group('content-v4')]
#[Group('serial')]
final class PublicationReadTimingTest extends ApiTestCase
{
    use PublicationReadContract;

    /** @var array{pageId:string,contentId:string,otherId:string,path:string,database:string}|null */
    private static ?array $fixture = null;

    public function testReadTimesMeetTheUnchangedBudgetsInControlledConditions(): void
    {
        $this->assertPublicationReadContract(assertTimings: true, committedFixture: $this->fixture());
    }

    /** A test of its own, so the other reads of the menu do not decide whether it is reached. */
    public function testTheCategoriesTakeAtMost100MsWhateverTheNumberOfListings(): void
    {
        $db = self::getContainer()->get(Connection::class);
        $this->publicationFixture($db, $this->fixture());
        $this->assertCategoryPart($db, $this->categoryVolume($db), self::furtherListings($db), limitMs: 100);
    }

    /** The runner sends it once for the whole process.
     * @return array{pageId:string,contentId:string,otherId:string,path:string,database:string} */
    private function fixture(): array
    {
        if (null !== self::$fixture) {
            return self::$fixture;
        }
        $input = json_decode(stream_get_contents(STDIN), true, flags: \JSON_THROW_ON_ERROR);
        self::assertIsArray($input);
        self::assertIsString($input['database'] ?? null);
        self::assertMatchesRegularExpression('/basic_n3_perf_[a-f0-9]{16}(?:\.sqlite)?$/D', $input['database']);
        self::assertIsArray($input['fixture'] ?? null);

        foreach (['pageId', 'contentId', 'otherId'] as $key) {
            self::assertIsString($input['fixture'][$key] ?? null);
            self::assertTrue(Uuid::isValid($input['fixture'][$key]));
        }
        self::assertIsString($input['fixture']['path'] ?? null);

        /** @var array{pageId:string,contentId:string,otherId:string,path:string,database:string} $fixture */
        $fixture = [...$input['fixture'], 'database' => $input['database']];

        return self::$fixture = $fixture;
    }
}
