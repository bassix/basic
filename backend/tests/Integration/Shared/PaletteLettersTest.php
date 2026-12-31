<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use App\Core\Customers\Application\Person\People;
use App\Core\Customers\Application\Person\PersonInput;
use App\Core\Shared\Application\AdminListWindow;
use App\Core\Shared\Application\FoldedText;
use App\Core\Shared\Infrastructure\Persistence\PaletteFilter;
use App\Tests\Support\CustomerAccounts;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\AbstractMySQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/**
 * Names with accents in the search of the administration (#2860). SQLite folds ASCII only, so the filter of the palette has a
 * table of letters, and the lists try several spellings. Every Latin letter goes through both here, on the selected engine.
 */
final class PaletteLettersTest extends KernelTestCase
{
    use CustomerAccounts;

    /**
     * What the palette compares in the end decides; a letter that the filter does not admit would never get there.
     * MariaDB LIKE counts combining marks separately, so check both inputs through the same composition as a write.
     * Keep testing raw decomposed rows on the other engines.
     */
    public function testTheFilterAdmitsWhateverTheComparisonFinds(): void
    {
        $db = self::getContainer()->get(Connection::class);
        $mariaDb = $db->getDatabasePlatform() instanceof AbstractMySQLPlatform;
        $missing = [];

        foreach ($this->letters() as $letter) {
            $folded = FoldedText::of($letter);
            $forms = ['composed' => $letter, 'decomposed' => (string) \Normalizer::normalize($letter, \Normalizer::FORM_D)];

            foreach ($forms as $form => $input) {
                $violations = [];
                $stored = PersonInput::text('companyName', $input, 100, $violations);
                self::assertSame($letter, $stored, $form);

                if (!$mariaDb && $input !== $stored && !$this->admits($db, 'S' . $input . 'o', 's' . $folded . 'o')) {
                    $missing[] = $letter . ' raw ' . $form . ' for ' . $folded;
                }

                if (!$this->admits($db, 'S' . $stored . 'o', 's' . $folded . 'o')) {
                    $missing[] = $letter . ' ' . $form . ' for ' . $folded;
                }
            }
        }
        self::assertSame([], $missing);
    }

    /** @return iterable<string, array{string, string}> a name and what somebody types */
    public static function names(): iterable
    {
        yield 'Portuguese' => ['São Tomé', 'sao'];

        yield 'Swedish' => ['Åberg', 'aberg'];

        yield 'Czech' => ['Dvořák Žižka', 'dvorak ziz'];

        yield 'Hungarian' => ['Erdős', 'erdos'];

        yield 'Danish keeps a letter of its own' => ['Søren', 'Sør'];

        yield 'signs of the pattern stay signs' => ['[a*c?] São', '[a*c?] s'];
    }

    #[DataProvider('names')]
    public function testANameIsAdmittedWithAndWithoutItsAccents(string $name, string $typed): void
    {
        $db = self::getContainer()->get(Connection::class);

        foreach ([$typed, $name] as $words) {
            self::assertTrue($this->admits($db, $name, FoldedText::of($words)), $words);
        }
    }

    /** The list of customers finds a name in the spelling somebody reads there, in small letters and in capitals. */
    public function testTheListFindsEveryLetterAsItIsTyped(): void
    {
        $db = self::getContainer()->get(Connection::class);
        $people = self::getContainer()->get(People::class);
        $window = AdminListWindow::read(['page' => '1'], 25);
        self::assertInstanceOf(AdminListWindow::class, $window);
        $customer = self::customerWith('letters@example.org', null)['customer'];
        $sqlite = $db->getDatabasePlatform() instanceof SQLitePlatform;
        $missing = [];

        // İ is two characters in lower case for PHP and a plain i for PostgreSQL; none of our languages has it.
        foreach (array_diff($this->letters(), ['İ']) as $letter) {
            [$small, $capital] = [mb_strtolower($letter), mb_strtoupper($letter)];
            // A few letters have no pair: the capital of the dotless i is the ordinary one, and the sharp s becomes two.
            $pair = $small === mb_strtolower($capital) && $capital === mb_strtoupper($small)
                && ($sqlite || 1 !== preg_match('/\p{Lt}/u', $letter));
            $db->update('customer', ['kind' => 'company', 'company_name' => 'X' . $letter . 'rna'], ['id' => $customer]);

            $typedForms = $pair ? [$letter, $small, $capital] : [$letter];
            $typedForms[] = (string) \Normalizer::normalize($letter, \Normalizer::FORM_D);

            foreach (array_unique($typedForms) as $typed) {
                if ([] === $people->page($window, 'x' . $typed . 'RNA', '', '', '', 'created', 'desc')['items']) {
                    $missing[] = $letter . ' as ' . $typed;
                }
            }
        }
        self::assertSame([], $missing);
    }

    /** The combined list compares once more to say which person was found. MariaDB folds both letters only with a pair of their own. */
    public function testTheCombinedListFindsAPersonByRareLetters(): void
    {
        $people = self::getContainer()->get(People::class);
        $window = AdminListWindow::read(['page' => '1'], 25);
        self::assertInstanceOf(AdminListWindow::class, $window);
        $customer = self::customerWith('letters@example.org', null)['customer'];
        self::getContainer()->get(Connection::class)->update('customer_person', ['last_name' => 'XȺrẞɎna'], ['customer_id' => $customer]);

        foreach (['XȺrẞɎna', 'xⱥrßɏna'] as $typed) {
            self::assertCount(1, $people->page($window, $typed, '', '', '', 'created', 'desc', true)['items'], $typed);
        }
    }

    /** One row with this name, compared as the columns of the records are. */
    private function admits(Connection $db, string $name, string $needle): bool
    {
        $collation = $db->getDatabasePlatform() instanceof AbstractMySQLPlatform ? ' COLLATE utf8mb4_unicode_ci' : '';
        $sql = 'SELECT n.id FROM (SELECT 1 AS id, ' . $db->quote($name) . $collation . ' AS name) n WHERE 1 = 1';

        return [] !== [...PaletteFilter::rows($db, $sql, ['n.name'], $needle, 'n.id')];
    }

    /** @return list<string> */
    private function letters(): array
    {
        $letters = array_map(mb_chr(...), [...range(0x00C0, 0x024F), ...range(0x1E00, 0x1EFF)]);

        return array_values(array_filter($letters, static fn (string $letter): bool => 1 === preg_match('/^\p{L}$/u', $letter)));
    }
}
