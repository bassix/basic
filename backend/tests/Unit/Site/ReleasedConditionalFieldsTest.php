<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Site\Application\OperatorRules;
use App\Core\Site\Application\ReleasedConditionalFields;
use App\Tests\Support\CanaryOperator;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class ReleasedConditionalFieldsTest extends TestCase
{
    /**
     * @param list<string> $expectedConditional
     */
    #[DataProvider('cases')]
    public function testReleaseFollowsTheMatrixForLegalFormAndOffering(string $legalForm, string $offering, array $expectedConditional): void
    {
        $released = new ReleasedConditionalFields(OperatorRules::fromFile(\dirname(__DIR__, 3) . '/config/operator-rules.yaml'))->for(CanaryOperator::create($legalForm, $offering)->operator);

        foreach (['registerCourt', 'registerNumber', 'responsibleAddress'] as $field) {
            self::assertSame(in_array($field, $expectedConditional, true), in_array($field, $released, true), $field);
        }
        self::assertNotContains('dpoEmail', $released);
        self::assertContains('vatId', $released);
        self::assertContains('hostingProvider', $released);
    }

    /** @return iterable<string, array{string, string, list<string>}> */
    public static function cases(): iterable
    {
        yield 'register form, company' => ['gmbh', 'company', ['registerCourt', 'registerNumber']];

        yield 'register form, editorial' => ['ag', 'editorial', ['registerCourt', 'registerNumber', 'responsibleAddress']];

        yield 'no register form, editorial' => ['sole_proprietor', 'editorial', ['responsibleAddress']];

        yield 'no register form, freelance' => ['gbr', 'freelance', []];

        yield 'association register' => ['ev', 'company', ['registerCourt', 'registerNumber']];

        yield 'partnership register' => ['partg', 'freelance', ['registerCourt', 'registerNumber']];

        yield 'unknown legal form is conservative' => ['something-new', 'company', []];
    }
}
