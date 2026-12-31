<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Site\Application\OperatorRules;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class OperatorRulesTest extends TestCase
{
    private const string FILE = __DIR__ . '/../../../config/operator-rules.yaml';

    public function testARuleAppliesOnlyWhenEveryConditionHolds(): void
    {
        $rules = OperatorRules::fromFile(self::FILE);

        self::assertContains('registerCourt', $rules->required('gmbh', 'DE', 'company'));
        self::assertNotContains('registerCourt', $rules->required('sole_proprietor', 'DE', 'company'));
        self::assertContains('responsiblePerson', $rules->required('gbr', 'AT', 'editorial'));
        self::assertTrue($rules->applies('responsibleAddress', 'gbr', 'DE', 'editorial'));
        self::assertFalse($rules->applies('responsibleAddress', 'gbr', 'DE', 'company'));
        self::assertTrue($rules->applies('city', 'gbr', 'DE', 'company'));
        self::assertNotContains('dpoEmail', $rules->released('gmbh', 'DE', 'editorial'));
    }

    public function testAMatrixNamingAnUnknownFieldOrFactIsRefused(): void
    {
        foreach (["rules:\n  - when: { legalForm: [gmbh] }\n    require: [registerCourtt]\n", "rules:\n  - when: { size: [big] }\n    require: [vatId]\n"] as $broken) {
            $file = tempnam(sys_get_temp_dir(), 'rules');
            file_put_contents($file, "legalForms: [gmbh]\nofferings: [company]\nrequired: []\nreleased: []\nconditional: []\n" . $broken);

            try {
                OperatorRules::fromFile($file);
                self::fail('A broken matrix must not load.');
            } catch (\InvalidArgumentException) {
                self::addToAssertionCount(1);
            } finally {
                unlink($file);
            }
        }
    }
}
