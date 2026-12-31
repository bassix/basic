<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use App\Core\Site\Application\OperatorRecord;
use App\Core\Site\Application\OperatorRules;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** The full conformance run's shared profile and shipped examples must stay loadable in ordinary PR CI. */
#[Group('critical')]
final class SetOperatorExamplesTest extends TestCase
{
    public function testConformanceAndShippedSetOperatorsPassStrictValidation(): void
    {
        $root = __DIR__ . '/../../../..';
        $rules = OperatorRules::fromFile($root . '/backend/config/operator-rules.yaml');
        $profile = $this->readObject($root . '/bin/build-out-conformance/operator.json');
        $this->assertValidOperator($profile, $rules, 'acme-shop / german-legal (including E2E content)');

        $sets = glob($root . '/fixtures/{demo,project}/*/set.json', GLOB_BRACE);
        self::assertIsArray($sets);
        self::assertNotEmpty($sets);

        foreach ($sets as $path) {
            $set = $this->readObject($path);

            if (array_key_exists('operator', $set)) {
                self::assertIsArray($set['operator'], $path);
                $this->assertValidOperator($set['operator'], $rules, $path);
            }
        }
    }

    /** @param array<array-key, mixed> $record */
    private function assertValidOperator(array $record, OperatorRules $rules, string $source): void
    {
        self::assertSame([], array_diff(array_keys($record), OperatorRecord::FIELDS), $source);
        [, $violations] = OperatorRecord::check($record, $rules, true);
        self::assertSame([], $violations, $source);
    }

    /** @return array<array-key, mixed> */
    private function readObject(string $path): array
    {
        $json = file_get_contents($path);
        self::assertIsString($json, $path);
        self::assertInstanceOf(\stdClass::class, json_decode($json, false, 32, \JSON_THROW_ON_ERROR), $path);
        $record = json_decode($json, true, 32, \JSON_THROW_ON_ERROR);
        self::assertIsArray($record, $path);

        return $record;
    }
}
