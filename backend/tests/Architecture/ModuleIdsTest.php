<?php

declare(strict_types=1);

namespace App\Tests\Architecture;

use App\Core\Shared\Module\ModuleRegistry;
use PhpParser\Node\Scalar\String_;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Finder\Finder;

#[Group('critical')]
final class ModuleIdsTest extends TestCase
{
    /**
     * Exact counts force removal of stale allowances, even when a file still has other uses.
     *
     * Some entries name no module at all: the request field `email` and the table `customer_account` are called like
     * one. For the person model and the customer sign-in these are `PersonInput`, `CustomerSignInRequest`,
     * `CustomerAuthenticator` and `DoctrineResetMailRecords` (#2506, #2508; approved by the Product Owner on 2026-12-23).
     * `CarriedCustomers` declares the same table for the move of records (#2600); it became an entry when the customer
     * area got its module id.
     */
    public function testOnlyTheOwningContextAndRegistryNameModules(): void
    {
        $baseline = json_decode((string) file_get_contents(__DIR__ . '/module-ids.json'), true, flags: JSON_THROW_ON_ERROR);
        self::assertSame($baseline, $this->foreignLiterals(), 'Remove new module literals. Only shrink the baseline when removing old uses.');
    }

    /** @return array<string, int> */
    private function foreignLiterals(): array
    {
        $modules = ModuleRegistry::all();
        $counts = [];

        foreach (new Finder()->files()->in(__DIR__ . '/../../src')->exclude('Project')->name('*.php') as $file) {
            $path = $file->getRelativePathname();

            if ('Core/Shared/Module/ModuleRegistry.php' === $path) {
                continue;
            }

            foreach (\PhpToken::tokenize($file->getContents()) as $token) {
                if (T_CONSTANT_ENCAPSED_STRING !== $token->id) {
                    continue;
                }
                $id = String_::parse($token->text);

                if (isset($modules[$id]) && !str_starts_with($path, 'Core/' . $modules[$id]->context . '/')) {
                    $key = $path . ':' . $id;
                    $counts[$key] = ($counts[$key] ?? 0) + 1;
                }
            }
        }
        ksort($counts);

        return $counts;
    }
}
