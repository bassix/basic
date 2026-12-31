<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Application\ModuleSchema;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class ModuleSchemaTest extends TestCase
{
    /** @param array<mixed> $rule */
    #[TestWith([['float', 1]])]
    #[TestWith([['bool', 0]])]
    #[TestWith([['int', '%app.limit%', 10, 1]])]
    #[TestWith([['bool', '%app.first%%app.second%']])]
    #[TestWith([['int', 1, 2, 1]])]
    #[TestWith([['int', 0, 1, 10]])]
    #[TestWith([['enum', 'other', ['list']]])]
    #[TestWith([['bool']])]
    public function testInvalidDeclarationNamesItsOwner(array $rule): void
    {
        $this->expectException(\InvalidArgumentException::class);
        $this->expectExceptionMessageIsOrContains('sample.preference');
        ModuleSchema::validate('sample', ['preference' => $rule]);
    }

    #[TestWith([0])]
    #[TestWith([3651])]
    #[TestWith(['365'])]
    public function testRetentionIsABoundedInteger(int|string $days): void
    {
        $schema = new ModuleSchema(['contact' => \App\Core\Contact\Application\SettingsSchema::FIELDS]);
        $switches = ['confirmation' => false, 'notifyOperator' => true];

        foreach ([1, 3650] as $limit) {
            $schema->check('contact', ['retentionDays' => $limit] + $switches);
        }
        $this->expectException(Rejected::class);
        $schema->check('contact', ['retentionDays' => $days] + $switches);
    }

    /** @param array<string,mixed> $payload */
    #[TestWith([[], 'required'])]
    #[TestWith([['view' => false], 'invalid'])]
    #[TestWith([['view' => 'cards'], 'invalid'])]
    #[TestWith([['view' => 'list', 'unknown' => true], null])]
    public function testOnlyCompleteTypedReplacements(array $payload, ?string $code): void
    {
        try {
            new ModuleSchema(['blog' => \App\Core\Blog\Application\SettingsSchema::FIELDS])->check('blog', $payload);
            self::fail('Replacement accepted.');
        } catch (Rejected $e) {
            self::assertSame(null === $code ? Rejection::InvalidRequest : Rejection::Validation, $e->reason);

            if (null !== $code) {
                self::assertSame([['field' => 'view', 'code' => $code]], $e->violations);
            }
        }
    }
}
