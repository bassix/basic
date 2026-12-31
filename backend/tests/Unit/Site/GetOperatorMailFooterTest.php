<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Site\Application\GetOperatorMailFooter;
use App\Core\Site\Application\GetPublicOperator;
use App\Core\Site\Application\OperatorMailFooter;
use App\Core\Site\Application\OperatorRules;
use App\Core\Site\Application\PublicContacts;
use App\Core\Site\Application\ReleasedConditionalFields;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\FilesystemLegalContent;
use App\Tests\Support\CanaryOperator;
use App\Tests\Support\MailFooterExample;
use App\Tests\Support\OperatorEdit;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class GetOperatorMailFooterTest extends TestCase
{
    public function testThePublishedPortFreezesOnlyThePublicReleaseWithLegalPageLabels(): void
    {
        $canary = CanaryOperator::create();
        $site = self::createStub(SiteRepository::class);
        $site->method('operator')->willReturn($canary->operator);
        $legal = new FilesystemLegalContent(\dirname(__DIR__, 4) . '/content');
        $footer = $this->builder($site, $legal);
        self::assertInstanceOf(OperatorMailFooter::class, $footer);
        $snapshot = $footer(Settings::LOCALES);
        self::assertNotNull($snapshot);
        self::assertSame(array_diff_key($canary->contacts, ['fax' => true]) + ['website' => $canary->operator->website], $snapshot->contacts);
        self::assertSame([
            'seat'            => $canary->operator->city,
            'owner'           => $canary->operator->owner['name'],
            'representatives' => $canary->operator->representatives[0]['name'],
            'registerCourt'   => $canary->operator->registerCourt,
            'registerNumber'  => $canary->operator->registerNumber,
            'vatId'           => $canary->operator->vatId,
        ], $snapshot->details);

        foreach (Settings::LOCALES as $locale) {
            self::assertContains($legal->labels($locale)['legalForm']['gmbh'], $snapshot->lines[$locale]);
            self::assertContains(\Locale::getDisplayRegion('und-DE', $locale), $snapshot->lines[$locale]);
            self::assertContains($canary->operator->street . ' ' . $canary->operator->houseNumber, $snapshot->lines[$locale]);
            self::assertContains($canary->operator->addressSuffix, $snapshot->lines[$locale]);
            self::assertContains($canary->operator->region, $snapshot->lines[$locale]);
        }
        $json = json_encode($snapshot->toArray(), \JSON_THROW_ON_ERROR);

        foreach (array_diff($canary->hidden, $canary->contacts) as $hidden) {
            foreach (CanaryOperator::variants($hidden) as $variant) {
                self::assertStringNotContainsString($variant, $json);
            }
        }
        $before = $snapshot->toArray();
        OperatorEdit::apply($canary->operator, legalName: 'Changed later');
        OperatorEdit::apply($canary->operator, publicEmail: 'changed@example.org');
        OperatorEdit::plant($canary->operator, 'registerNumber', 'CHANGED');
        self::assertSame($before, $snapshot->toArray());
        self::assertNotEquals($before, $footer(Settings::LOCALES)?->toArray());
    }

    public function testSparseLegalFieldsAndUnreleasedLegacyRegisterValuesAreOmitted(): void
    {
        $operator = MailFooterExample::operator(true);
        $site = self::createStub(SiteRepository::class);
        $site->method('operator')->willReturn($operator);
        $footer = $this->builder($site, new FilesystemLegalContent(\dirname(__DIR__, 4) . '/content'));
        self::assertSame(['seat' => 'Dormagen'], $footer(['en'])?->details);

        OperatorEdit::plant($operator, 'legalForm', 'sole_proprietor');
        OperatorEdit::plant($operator, 'registerNumber', 'private-unreleased-register-canary');
        OperatorEdit::plant($operator, 'registerCourt', 'private-unreleased-court-canary');
        OperatorEdit::plant($operator, 'owner', ['name' => 'Owner Example', 'email' => 'private-owner@example.invalid']);
        OperatorEdit::plant($operator, 'representatives', [['sameAs' => 'owner']]);
        self::assertSame(['seat' => 'Dormagen', 'owner' => 'Owner Example', 'representatives' => 'Owner Example'], $footer(['en'])->details);
    }

    public function testLegalUrlsUseTheConfiguredFirstPartyBaseAndKeepItsPath(): void
    {
        $site = self::createStub(SiteRepository::class);
        $site->method('operator')->willReturn(MailFooterExample::operator());
        $legal = new FilesystemLegalContent(\dirname(__DIR__, 4) . '/content');
        $public = new GetPublicOperator($site, new ReleasedConditionalFields(OperatorRules::fromFile(\dirname(__DIR__, 3) . '/config/operator-rules.yaml')));
        $snapshot = new GetOperatorMailFooter(
            $public,
            new PublicContacts($site),
            $legal,
            MailFooterExample::modules(),
            'https://first-party.example/site/'
        )([
            'en',
            'de',
        ]);
        self::assertNotNull($snapshot);
        self::assertSame(['contactForm' => 'https://first-party.example/site/de/kontakt', 'legalNotice' => 'https://first-party.example/site/de/impressum', 'privacy' => 'https://first-party.example/site/de/datenschutz'], $snapshot->view('de')['links']);

        foreach (['', 'http://first-party.example', 'https://user:secret@first-party.example', 'https://first-party.example?redirect=evil', 'https://first-party.example#fragment'] as $invalid) {
            self::assertSame([], new GetOperatorMailFooter($public, new PublicContacts($site), $legal, MailFooterExample::modules(), $invalid)(['en'])?->links);
        }
    }

    /** @return iterable<string, array{string, string, string}> */
    public static function legalSlugs(): iterable
    {
        yield 'de' => ['de', 'impressum', 'datenschutz'];

        yield 'en' => ['en', 'legal-notice', 'privacy'];

        yield 'es' => ['es', 'aviso-legal', 'privacidad'];

        yield 'fr' => ['fr', 'mentions-legales', 'confidentialite'];

        yield 'it' => ['it', 'note-legali', 'informativa-privacy'];

        yield 'nl' => ['nl', 'juridische-informatie', 'privacyverklaring'];

        yield 'pl' => ['pl', 'nota-prawna', 'polityka-prywatnosci'];
    }

    #[DataProvider('legalSlugs')]
    public function testLegalUrlsUseTheLocalizedPublicRouteSlugs(string $locale, string $legalNotice, string $privacy): void
    {
        $links = MailFooterExample::snapshot()->view($locale)['links'];
        self::assertSame([
            'contactForm' => 'https://example.com/' . $locale . '/' . (['de' => 'kontakt', 'pl' => 'kontakt', 'es' => 'contacto', 'it' => 'contatti'][$locale] ?? 'contact'),
            'legalNotice' => 'https://example.com/' . $locale . '/' . $legalNotice,
            'privacy'     => 'https://example.com/' . $locale . '/' . $privacy,
        ], $links);

        // Read the actual route data so a frontend slug change cannot silently break mail URLs.
        $source = file_get_contents(\dirname(__DIR__, 4) . '/frontend/libs/core/i18n/src/legal-slugs.ts');
        self::assertNotFalse($source);

        foreach (['legal-notice' => $legalNotice, 'privacy' => $privacy] as $page => $slug) {
            if (1 !== preg_match('/(?:\x27' . $page . '\x27|' . $page . '): \{([^}]+)\}/', $source, $table)) {
                self::fail('Missing legal route table for ' . $page);
            }

            if (1 !== preg_match('/\b' . $locale . ': \x27([^\x27]+)\x27/', $table[1], $entry)) {
                self::fail('Missing legal route slug for ' . $locale);
            }

            self::assertSame($slug, $entry[1]);
        }
    }

    public function testTermsFollowTheSiteSwitchAndEveryLocalizedWebsiteSlug(): void
    {
        $site = self::createStub(SiteRepository::class);
        $site->method('operator')->willReturn(MailFooterExample::operator());
        $settings = new Settings('Example', 'en', Settings::LOCALES, 'Europe/Berlin', legalTerms: true);
        $site->method('settings')->willReturn($settings);
        $rules = OperatorRules::fromFile(\dirname(__DIR__, 3) . '/config/operator-rules.yaml');
        $footer = new GetOperatorMailFooter(
            new GetPublicOperator(
                $site,
                new ReleasedConditionalFields($rules)
            ),
            new PublicContacts($site),
            new FilesystemLegalContent(\dirname(
                __DIR__,
                4
            ) . '/content'),
            MailFooterExample::modules(),
            'https://example.com',
            $site
        );
        $snapshot = $footer(Settings::LOCALES);
        self::assertNotNull($snapshot);
        $slugs = ['en' => 'terms', 'de' => 'agb', 'pl' => 'regulamin', 'fr' => 'conditions-generales', 'es' => 'condiciones', 'nl' => 'algemene-voorwaarden', 'it' => 'termini-e-condizioni'];

        foreach ($slugs as $locale => $slug) {
            self::assertSame('https://example.com/' . $locale . '/' . $slug, $snapshot->view($locale)['links']['terms']);
        }
        $settings->changeContent(false, true, 30, false, true);
        self::assertArrayNotHasKey('terms', $footer(['en'])?->view('en')['links'] ?? []);
    }

    public function testSparseAndMissingOperatorsDoNotCreateEmptyLinesOrPrivateFallbacks(): void
    {
        $operator = CanaryOperator::create()->operator;
        OperatorEdit::plant($operator, 'publicEmail', '');
        OperatorEdit::plant($operator, 'publicPhone', ' ');
        OperatorEdit::plant($operator, 'mobile', null);
        OperatorEdit::plant($operator, 'whatsapp', null);
        OperatorEdit::plant($operator, 'website', 'http://unsafe.example.org');
        OperatorEdit::plant($operator, 'addressSuffix', null);
        OperatorEdit::plant($operator, 'region', '');
        $site = self::createStub(SiteRepository::class);
        $site->method('operator')->willReturnOnConsecutiveCalls($operator, null);
        $footer = $this->builder($site, new FilesystemLegalContent(\dirname(__DIR__, 4) . '/content'));
        $snapshot = $footer(['en']);
        self::assertNotNull($snapshot);
        self::assertSame([], $snapshot->contacts);
        self::assertCount(5, $snapshot->lines['en']);
        self::assertNotContains('', $snapshot->lines['en']);
        self::assertNull($footer(['en']));
    }

    /** @return iterable<string, array{string, string, bool}> */
    public static function legalNames(): iterable
    {
        yield 'localized label' => ['Example Studio GmbH', 'gmbh', false];

        yield 'case insensitive' => ['Example Studio gMbH ', 'gmbh', false];

        yield 'raw code' => ['Example Studio UG', 'ug', false];

        yield 'long localized label' => ['Example Studio UG (LIMITED LIABILITY)', 'ug', false];

        yield 'missing suffix' => ['Example Studio', 'ug', true];

        yield 'form inside name' => ['GmbH Services', 'gmbh', true];
    }

    #[DataProvider('legalNames')]
    public function testTheLegalFormIsOnlyAddedWhenMissingFromTheName(string $name, string $form, bool $separate): void
    {
        $operator = CanaryOperator::create($form)->operator;
        OperatorEdit::plant($operator, 'legalName', $name);
        $site = self::createStub(SiteRepository::class);
        $site->method('operator')->willReturn($operator);
        $legal = new FilesystemLegalContent(\dirname(__DIR__, 4) . '/content');
        $snapshot = $this->builder($site, $legal)(['en']);

        self::assertNotNull($snapshot);
        self::assertSame($name, $snapshot->lines['en'][0]);
        self::assertSame($separate, \in_array($legal->labels('en')['legalForm'][$form], $snapshot->lines['en'], true));
    }

    private function builder(SiteRepository $site, FilesystemLegalContent $legal): GetOperatorMailFooter
    {
        $rules = OperatorRules::fromFile(\dirname(__DIR__, 3) . '/config/operator-rules.yaml');

        return new GetOperatorMailFooter(
            new GetPublicOperator(
                $site,
                new ReleasedConditionalFields($rules)
            ),
            new PublicContacts($site),
            $legal,
            MailFooterExample::modules()
        );
    }
}
