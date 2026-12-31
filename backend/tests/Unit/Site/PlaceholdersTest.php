<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Site\Application\ContactKind;
use App\Core\Site\Application\ContactSpans;
use App\Core\Site\Application\GetPublicOperator;
use App\Core\Site\Application\GetSite;
use App\Core\Site\Application\OperatorRules;
use App\Core\Site\Application\Placeholders;
use App\Core\Site\Application\ReleasedConditionalFields;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\Operator;
use App\Core\Site\Domain\Settings;
use App\Tests\Support\CanaryOperator;
use App\Tests\Support\FixedClock;
use App\Tests\Support\OperatorEdit;
use Monolog\Handler\TestHandler;
use Monolog\Level;
use Monolog\Logger;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class PlaceholdersTest extends TestCase
{
    private const array LABELS = ['empty' => 'not provided', 'legalForm' => ['gmbh' => 'GmbH (de)', 'ug' => 'UG']];

    private ?TestHandler $logs = null;

    public function testAllowedKeysResolveFromTheOperatorAndSiteViewsAndTheClock(): void
    {
        $canary = CanaryOperator::create();
        $operator = $canary->operator;
        $text = $this->resolve('{{operator.public.legalName}}|{{ operator.public.address.city }}|{{operator.public.details.hostingProvider}}|{{site.siteName}}|{{site.locales}}|{{date.year}}|{{operator.public.representatives}}', $operator);

        self::assertSame(
            implode('|', [$this->escaped($operator->legalName), $this->escaped($operator->city), $this->escaped($operator->hostingProvider), 'Basic Demo', 'en\\, de', '2031', $this->escaped($operator->representatives[0]['name'])]),
            $text,
        );
        self::assertSame([], $this->logs()->getRecords());
    }

    public function testTheWebsiteIsPublicPlainTextAndEscapedLikeEveryOtherValue(): void
    {
        $operator = CanaryOperator::create()->operator;
        OperatorEdit::plant($operator, 'website', 'https://example.org/team_page');

        self::assertSame('https\\:\\/\\/example\\.org\\/team\\_page', $this->resolve('{{operator.public.website}}', $operator));
        OperatorEdit::plant($operator, 'website', null);
        self::assertSame('', $this->resolve('{{operator.public.website}}', $operator));
        self::assertSame([], $this->logs()->getRecords());
    }

    public function testContactKindsBecomeInertTokensOnlyWhenTheContactExists(): void
    {
        $operator = CanaryOperator::create()->operator;
        OperatorEdit::plant($operator, 'whatsapp', null);
        $text = $this->resolve('[{{operator.public.email}}][{{operator.public.phone}}][{{operator.public.mobile}}][{{operator.public.whatsapp}}]', $operator);

        self::assertSame('[' . ContactSpans::token(ContactKind::Email) . '][' . ContactSpans::token(ContactKind::Phone) . '][' . ContactSpans::token(ContactKind::Mobile) . '][]', $text);
        self::assertStringNotContainsString($operator->publicEmail, $text);
        self::assertSame([], $this->logs()->getRecords());
    }

    /** @return iterable<string, array{string}> */
    public static function forbiddenKeys(): iterable
    {
        foreach ([
            'operator.dpoEmail', 'operator.contactRecipients', 'operator.fromAddress', 'operator.public.unknown', 'operator.public.dpoEmail',
            'operator.public.publicEmail', 'operator.public.fax', 'operator.public.contacts.email', 'operator.public.contacts.email.kind', 'operator.public.contacts.email.parts', 'operator.public.contacts.email.parts.0', 'operator.public.contacts', 'operator.public.address', 'operator.owner',
            'operator', 'operator.public', 'site.unknown', 'site.theme', 'team.secret', 'date.month',
        ] as $key) {
            yield $key => [$key];
        }
    }

    #[DataProvider('forbiddenKeys')]
    public function testForbiddenOrUnknownKeysRenderEmptyAndLogOneWarningWithTheKeyOnly(string $key): void
    {
        $canary = CanaryOperator::create();
        $text = $this->resolve('[{{' . $key . '}}][{{ ' . $key . ' }}]', $canary->operator);

        self::assertSame('[][]', $text);
        $records = $this->logs()->getRecords();
        self::assertCount(1, $records);
        self::assertSame(Level::Warning, $records[0]->level);
        self::assertSame(['placeholder' => $key], $records[0]->context);
        $logged = $records[0]->message . json_encode($records[0]->context);

        foreach ([...$canary->hidden, ...$canary->visible] as $value) {
            self::assertStringNotContainsString($value, $logged);
        }
    }

    public function testValuesCannotInjectMarkupOrPlaceholdersOrTokens(): void
    {
        $operator = CanaryOperator::create()->operator;
        OperatorEdit::plant($operator, 'legalName', "A*B <b>x</b> _y_ [l](javascript:x) {{operator.dpoEmail}}\n\n# H | " . ContactSpans::token(ContactKind::Email));
        $text = $this->resolve('{{operator.public.legalName}}', $operator);

        self::assertSame('A\*B \<b\>x\<\/b\> \_y\_ \[l\]\(javascript\:x\) \{\{operator\.dpoEmail\}\} \# H \| email', $text);
        self::assertSame([], $this->logs()->getRecords());
    }

    public function testTokenDelimitersInATemplateAreRemoved(): void
    {
        $text = $this->resolve('a' . ContactSpans::token(ContactKind::Email) . 'b', CanaryOperator::create()->operator);

        self::assertSame('aemailb', $text);
    }

    public function testMissingOperatorOrSettingsYieldNothing(): void
    {
        self::assertNull($this->placeholders(null, new Settings('Basic Demo', 'en', ['en'], 'UTC'))->resolve('x', 'en', self::LABELS));
        self::assertNull($this->placeholders(CanaryOperator::create()->operator, null)->resolve('x', 'en', self::LABELS));
    }

    public function testLegalFormAndCountryAreLabelledInTheLanguageOfThePage(): void
    {
        $operator = CanaryOperator::create()->operator;
        OperatorEdit::plant($operator, 'countryCode', 'DE');
        OperatorEdit::plant($operator, 'hostingCountry', 'PL');

        self::assertSame('GmbH \\(de\\)|Germany|Poland', $this->resolve('{{operator.public.legalForm}}|{{operator.public.address.countryCode}}|{{operator.public.details.hostingCountry}}', $operator));
        self::assertSame('Deutschland', $this->resolve('{{operator.public.address.countryCode}}', $operator, 'de'));
        self::assertSame('Niemcy', $this->resolve('{{operator.public.address.countryCode}}', $operator, 'pl'));
    }

    public function testUnknownLegalFormAndCountryFallBackToTheRawValue(): void
    {
        $operator = CanaryOperator::create(legalForm: 'other')->operator;
        OperatorEdit::plant($operator, 'countryCode', 'ZZ');
        OperatorEdit::plant($operator, 'hostingCountry', 'canary-country');

        self::assertSame('other|ZZ|canary\\-country', $this->resolve('{{operator.public.legalForm}}|{{operator.public.address.countryCode}}|{{operator.public.details.hostingCountry}}', $operator));
    }

    public function testRowsWithOnlyEmptyPlaceholdersAreLeftOutAndRowsWithAValueOrWithoutPlaceholdersStay(): void
    {
        $operator = CanaryOperator::create()->operator;
        OperatorEdit::plant($operator, 'region', null);
        OperatorEdit::plant($operator, 'addressSuffix', null);

        $text = $this->resolve("| A | B |\n|---|---|\n| Region | {{operator.public.address.region}} |\n| Street | {{operator.public.address.street}} {{operator.public.address.addressSuffix}} |\n| Fixed | text |", $operator);

        self::assertStringNotContainsString('Region', (string) $text);
        self::assertStringContainsString('| Street |', (string) $text);
        self::assertStringContainsString('| Fixed | text |', (string) $text);
        self::assertStringContainsString('|---|---|', (string) $text);
    }

    public function testTableWithoutRowsAndItsLoneHeadingAreLeftOut(): void
    {
        $operator = CanaryOperator::create()->operator;
        OperatorEdit::plant($operator, 'region', null);
        OperatorEdit::plant($operator, 'economicId', null);
        $table = "| A | B |\n|---|---|\n| X | {{operator.public.address.region}} |\n| Y | {{operator.public.details.economicId}} |\n";

        $alone = $this->resolve("# T\n\nIntro\n\n## Only table\n\n" . $table . "\n## Next\n\nText", $operator);
        self::assertSame("# T\n\nIntro\n\n## Next\n\nText", preg_replace('/\n{3,}/', "\n\n", (string) $alone));

        $withText = $this->resolve("## Section\n\n" . $table . "\nAfter the table", $operator);
        self::assertSame("## Section\n\n\nAfter the table", $withText);

        $last = $this->resolve("## Last\n\n" . $table, $operator);
        self::assertSame('', trim((string) $last));
    }

    public function testThePreviewKeepsEmptyRowsAndMarksThem(): void
    {
        $operator = CanaryOperator::create()->operator;
        OperatorEdit::plant($operator, 'region', null);
        $template = "| A | B |\n|---|---|\n| Region | {{operator.public.address.region}} |";

        self::assertSame("| A | B |\n|---|---|\n| Region | *(not provided)* |", $this->resolve($template, $operator, 'en', $operator));
    }

    /** @return iterable<string, array{string, string}> */
    public static function legalForms(): iterable
    {
        yield 'GbR has no register' => ['gbr', "| A | B |\n|---|---|\n| Region | *(not provided)* |"];

        yield 'GmbH expects a register' => ['gmbh', "| A | B |\n|---|---|\n| Register court | *(not provided)* |\n| Region | *(not provided)* |"];
    }

    #[DataProvider('legalForms')]
    public function testThePreviewLeavesOutRowsThatDoNotApplyToTheLegalForm(string $legalForm, string $expected): void
    {
        $operator = CanaryOperator::create($legalForm)->operator;
        OperatorEdit::plant($operator, 'region', null);
        OperatorEdit::plant($operator, 'registerCourt', null);
        $template = "| A | B |\n|---|---|\n| Register court | {{operator.public.details.registerCourt}} |\n| Region | {{operator.public.address.region}} |";

        self::assertSame($expected, $this->resolve($template, $operator, 'en', $operator));
    }

    private function resolve(string $template, Operator $operator, string $locale = 'en', ?Operator $draft = null): ?string
    {
        return $this->placeholders($operator, new Settings('Basic Demo', 'en', ['en', 'de'], 'Europe/Berlin'))->resolve($template, $locale, self::LABELS, $draft);
    }

    private function placeholders(?Operator $operator, ?Settings $settings): Placeholders
    {
        $repository = new readonly class($operator, $settings) implements SiteRepository {
            public function __construct(private ?Operator $operator, private ?Settings $settings)
            {
            }

            public function operator(): ?Operator
            {
                return $this->operator;
            }

            public function settings(bool $fresh = false, bool $withPreferences = true): ?Settings
            {
                return $this->settings;
            }

            public function saveSettings(Settings $settings): void
            {
                throw new \LogicException('Read only.');
            }

            public function saveOperator(Operator $operator): void
            {
                throw new \LogicException('Read only.');
            }
        };

        return new Placeholders(new GetPublicOperator($repository, new ReleasedConditionalFields(OperatorRules::fromFile(\dirname(__DIR__, 3) . '/config/operator-rules.yaml'))), new GetSite($repository), new ReleasedConditionalFields(OperatorRules::fromFile(\dirname(__DIR__, 3) . '/config/operator-rules.yaml')), new FixedClock(), new Logger('test', [$this->logs()]));
    }

    private function logs(): TestHandler
    {
        return $this->logs ??= new TestHandler(Level::Debug);
    }

    private function escaped(string $value): string
    {
        return preg_replace('/[!-\/:-@\[-`{-~]/', '\\\\$0', $value) ?? '';
    }
}
