<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Site\Application\ContactNumber;
use App\Core\Site\Application\LegalContactRows;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** File scan of the starter templates (R-23-03, R-23-38, R-95-05a): no kernel, the real `content/legal/` directory. */
#[Group('critical')]
final class LegalTemplatesTest extends TestCase
{
    private const string ROOT = __DIR__ . '/../../../../content/legal';

    private const array LOCALES = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];

    private const array SLUGS = ['legal-notice', 'privacy', 'terms'];

    /** The placeholder pattern of the engine (`Placeholders::PATTERN`). */
    private const string PLACEHOLDER = '/\{\{\s*([A-Za-z0-9_.-]{1,64})\s*\}\}/';

    /** Required privacy headings per locale: actual logs and the complete storage inventory. */
    private const array PRIVACY_HEADINGS = [
        'en' => ['Hosting and server logs', 'Cookies and local storage'],
        'de' => ['Hosting und Server-Logfiles', 'Cookies und lokaler Speicher'],
        'pl' => ['Hosting i logi serwera', 'Pliki cookie i pamięć lokalna'],
        'fr' => ['Hébergement et journaux du serveur', 'Cookies et stockage local'],
        'es' => ['Alojamiento y registros del servidor', 'Cookies y almacenamiento local'],
        'nl' => ['Hosting en serverlogboeken', 'Cookies en lokale opslag'],
        'it' => ['Hosting e log del server', 'Cookie e archiviazione locale'],
    ];

    /** @return iterable<string, array{string, string}> */
    public static function templates(): iterable
    {
        foreach (self::LOCALES as $locale) {
            foreach (self::SLUGS as $slug) {
                yield $locale . '/' . $slug => [$locale, $slug];
            }
        }
    }

    public function testExactlyTheTwentyOneTemplatesTheSevenLabelFilesAndTheReadmeExist(): void
    {
        $expected = ['README.md'];

        foreach (self::LOCALES as $locale) {
            $expected[] = $locale . '/labels.json';

            foreach (self::SLUGS as $slug) {
                $expected[] = $locale . '/' . $slug . '.md';
            }
        }
        $found = array_map(static fn (string $file): string => substr($file, \strlen(self::ROOT) + 1), $this->files());
        sort($expected);
        sort($found);

        self::assertSame($expected, $found);
    }

    #[DataProvider('templates')]
    public function testFileStartsWithTheTemplateNotice(string $locale, string $slug): void
    {
        $firstLine = strtok($this->read($locale, $slug), "\n");

        self::assertIsString($firstLine);
        self::assertStringStartsWith('<!--', $firstLine);
        self::assertStringContainsString('Template, not legal advice', $firstLine);
        self::assertStringEndsWith('-->', $firstLine);
    }

    #[DataProvider('templates')]
    public function testOnlyPublicPlaceholdersAreUsed(string $locale, string $slug): void
    {
        $count = preg_match_all(self::PLACEHOLDER, $this->read($locale, $slug), $matches);

        self::assertGreaterThan(5, $count, 'A template without placeholders is not a template.');

        foreach ($matches[1] as $key) {
            self::assertMatchesRegularExpression('/^(operator\.public\.[A-Za-z.]+|site\.[A-Za-z.]+|date\.year)$/', $key);
        }
        self::assertStringNotContainsString('{{', preg_replace(self::PLACEHOLDER, '', $this->read($locale, $slug)) ?? '', 'A placeholder is malformed.');
    }

    /** @return iterable<string, array{string}> */
    public static function locales(): iterable
    {
        foreach (self::LOCALES as $locale) {
            yield $locale => [$locale];
        }
    }

    #[DataProvider('locales')]
    public function testPrivacyPolicyHasTheRequiredSectionsWithTheirFacts(string $locale): void
    {
        $privacy = $this->read($locale, 'privacy');
        [$logs, $cookies] = self::PRIVACY_HEADINGS[$locale];
        $section = static fn (string $heading): string => explode("\n## ", explode("\n## " . $heading . "\n", $privacy)[1] ?? '')[0];

        self::assertContains('## ' . $logs, explode("\n", $privacy));
        self::assertContains('## ' . $cookies, explode("\n", $privacy));
        self::assertStringContainsString('{{operator.public.details.hostingProvider}}', $section($logs));
        self::assertMatchesRegularExpression('/\[[^]\n]+\]/u', $section($logs), 'Actual log retention must be completed by the operator.');
        self::assertStringContainsString('TDDDG', $section($cookies));
        self::assertMatchesRegularExpression('/\b25\b/', $section($cookies), 'Section 25(2) TDDDG');

        foreach (['bx_scheme', 'bx_theme', 'bx_lang', '__Host-bx_session', 'bx_admin_lang', 'bx_admin_sidebar:*'] as $name) {
            self::assertMatchesRegularExpression('/^\\| `' . preg_quote($name, '/') . '` \\| .+ \\| .+ \\|$/m', $section($cookies), 'Every standard storage item needs its own purpose and lifetime.');
        }
        self::assertDoesNotMatchRegularExpression('/^\\| `bx_admin_sidebar` \\|/m', $section($cookies));
        $heading = ['es' => 'Boletín informativo', 'nl' => 'Nieuwsbrief'][$locale] ?? 'Newsletter';
        self::assertContains('## ' . $heading, explode("\n", $privacy));
        self::assertSame(1, substr_count($privacy, '<!-- section:newsletter -->'));
        self::assertSame(1, substr_count($privacy, '<!-- /section:newsletter -->'));
        $newsletter = explode('<!-- /section:newsletter -->', explode('<!-- section:newsletter -->', $privacy)[1])[0];
        $nameFacts = [
            'en' => ['optional name', 'change or remove your name', 'Unsubscribing retains the name', 'erasure removes it'],
            'de' => ['optionalen Namen', 'Namen im Präferenzzentrum ändern oder entfernen', 'Nach der Abmeldung bleibt der Name erhalten', 'bei der Löschung wird er entfernt'],
            'pl' => ['opcjonalne imię i nazwisko', 'zmienić lub usunąć imię i nazwisko', 'Po rezygnacji imię i nazwisko pozostaje zapisane', 'usunięcie rekordu usuwa również te dane'],
            'fr' => ['nom facultatif', 'modifier ou supprimer votre nom', 'Après la désinscription, le nom est conservé', 'l’effacement de la fiche supprime aussi le nom'],
            'es' => ['nombre opcional', 'cambiar o eliminar su nombre', 'Tras la baja, el nombre se conserva', 'la supresión del registro elimina también el nombre'],
            'nl' => ['optionele naam', 'naam wijzigen of verwijderen', 'Na afmelding blijft de naam bewaard', 'bij het wissen van het record wordt ook de naam verwijderd'],
            'it' => ['nome facoltativo', 'modificare o rimuovere il suo nome', 'Dopo la disiscrizione, il nome viene conservato', 'la cancellazione del record elimina anche il nome'],
        ];

        foreach ($nameFacts[$locale] as $fact) {
            self::assertStringContainsString($fact, $newsletter);
        }
        self::assertStringContainsString('{{operator.public.details.hostingProvider}}', $newsletter);
        $marker = ['de' => 'ZU ERGÄNZEN:', 'es' => 'COMPLETAR:', 'fr' => 'À COMPLÉTER :', 'it' => 'DA COMPLETARE:', 'nl' => 'INVULLEN:', 'pl' => 'DO UZUPEŁNIENIA:'][$locale] ?? 'TO COMPLETE:';
        self::assertStringContainsString('[' . $marker, $newsletter);
        self::assertSame('en' === $locale, str_contains($newsletter, 'TO COMPLETE:'));
        self::assertMatchesRegularExpression('/14.*7.*56/s', $newsletter);
        self::assertStringContainsString('Pwned Passwords', $privacy);
        self::assertStringContainsString('Superlative Enterprises Pty Ltd', $privacy);
    }

    #[DataProvider('locales')]
    public function testPrivacyPolicyDoesNotPromiseUnverifiedLogRetentionOrConsentExemption(string $locale): void
    {
        $privacy = $this->read($locale, 'privacy');

        self::assertDoesNotMatchRegularExpression('/\\b7\\s*(days|Tage|dni|jours|días|dagen|giorni)\\b/iu', explode('<!-- section:newsletter -->', $privacy)[0]);
        self::assertDoesNotMatchRegularExpression('/truncat|abgeschnitten|obcięt|tronqu|truncad|ingekort|tronc/iu', $privacy);
        self::assertDoesNotMatchRegularExpression('/no cookie banner|kein Cookie-Banner|brak banera|pas de bandeau|sin banner|geen cookiebanner|nessun banner (dei )?cookie/iu', $privacy);
        self::assertMatchesRegularExpression('/^\\|[^\\n]+\\|[^\\n]*\\b30\\b/mu', $privacy, 'The spam threshold must be documented.');
        self::assertMatchesRegularExpression('/^\\|[^\\n]+\\|[^\\n]*\\b90\\b/mu', $privacy, 'The failed-mail threshold must be documented.');
        self::assertMatchesRegularExpression('/\\[[^]\\n]*(scheduler|Scheduler|planifi|zaplanowane|pianific)[^]\\n]*\\]/iu', $privacy, 'The cleanup scheduler must be explicitly confirmed by the operator.');
    }

    #[DataProvider('locales')]
    public function testProviderSpecificDisputeDecisionIsNotPreselected(string $locale): void
    {
        $notice = $this->read($locale, 'legal-notice');

        foreach (['DDG', 'MStV', 'VSBG'] as $law) {
            self::assertStringContainsString($law, $notice);
        }
        self::assertMatchesRegularExpression('/^\\[[^]\\n]*VSBG[^]\\n]*\\]$/mu', $notice, 'The dispute decision must remain an explicit operator instruction.');
    }

    #[DataProvider('locales')]
    public function testNoAudienceMeasurementSectionYet(string $locale): void
    {
        self::assertDoesNotMatchRegularExpression('/^#{1,6} .*(Audience measurement|Reichweitenmessung|Misurazione dell’audience)/mi', $this->read($locale, 'privacy'));
    }

    #[DataProvider('locales')]
    public function testTermsDescribeTheStarterOfferAndKeepOperatorFactsAsCompletionFields(string $locale): void
    {
        $terms = $this->read($locale, 'terms');
        $notice = $this->read($locale, 'legal-notice');
        $headings = static fn (string $text): int => (int) preg_match_all('/^## /m', $text);

        self::assertSame(9, $headings($terms), 'All languages keep the structure of the English source.');
        self::assertSame($headings($this->read('en', 'terms')), $headings($terms));
        self::assertMatchesRegularExpression('/^\[[^]\n]+\]/mu', $terms, 'Liability and governing law stay visible completion fields.');
        self::assertGreaterThanOrEqual(5, preg_match_all('/\[[^]\n]{20,}\]/u', $terms), 'Operator-dependent parts are marked.');
        self::assertStringContainsString('{{operator.public.legalName}}', $terms);
        self::assertStringContainsString('{{operator.public.legalName}}', $notice);
        self::assertDoesNotMatchRegularExpression('/\b(Widerruf|withdrawal right|prawo odstąpienia|droit de rétractation|derecho de desistimiento|herroepingsrecht|diritto di recesso)/iu', $terms, 'No shop terms for an offer without a shop.');
    }

    public function testNoEmailAddressAndNoPhoneNumberInAnyFile(): void
    {
        foreach ($this->files() as $file) {
            $text = file_get_contents($file);
            self::assertIsString($text);
            self::assertDoesNotMatchRegularExpression('/[\w.+-]+@[\w-]+\.\w+/u', $text, $file);
            self::assertDoesNotMatchRegularExpression('/\+?\d[\d\s().\/-]{6,}\d/', $text, $file);
        }
    }

    public function testThePatternsCatchWhatTheyAreMeantFor(): void
    {
        foreach (['mail me: jane.doe+x@example.org', 'info@a-b.de'] as $positive) {
            self::assertMatchesRegularExpression('/[\w.+-]+@[\w-]+\.\w+/u', $positive);
        }

        foreach (['+49 221 4710142', '(0221) 4710-142', '0151 55501 01', '+492214710200'] as $positive) {
            self::assertMatchesRegularExpression('/\+?\d[\d\s().\/-]{6,}\d/', $positive);
        }

        foreach (['copyright 2031', 'section 25(2) no. 2 TDDDG', 'Article 6(1)(f)', 'within 7 days (Article 15)'] as $negative) {
            self::assertDoesNotMatchRegularExpression('/\+?\d[\d\s().\/-]{6,}\d/', $negative);
        }
    }

    public function testServerMergePreservesLabelsAndDisclosuresAndNeverIntroducesAContactValue(): void
    {
        $mobile = '<span class="bx-contact" data-kind="mobile"></span>';
        $whatsapp = '<span class="bx-contact" data-kind="whatsapp"></span>';
        $table = static fn (string $label, string $chatLabel, string $value = ''): string => '<table><tbody><tr><td>'
            . $label . '</td><td>' . $mobile . $value
            . '</td></tr><tr><td>' . $chatLabel . '</td><td>' . $whatsapp . '</td></tr></tbody></table>';

        foreach (['Handy', 'Mobile (emergencies only)', '<strong>Mobile</strong> (emergencies only)'] as $label) {
            $html = LegalContactRows::merge($table($label, 'WhatsApp'), true);
            self::assertSame(1, substr_count($html, '<tr>'));
            self::assertStringContainsString('<td>' . $label . '</td>', $html);
            self::assertStringContainsString('data-kind="mobile" data-whatsapp="true"', $html);
            self::assertDoesNotMatchRegularExpression('/data-kind="whatsapp"|data-parts|href=|[0-9]{6}|@/', $html);
        }

        foreach (['WhatsApp (nur Text)', 'WhatsApp, if offered', '<strong>WhatsApp</strong>'] as $label) {
            $html = LegalContactRows::merge($table('Handy', $label), true);
            self::assertSame(2, substr_count($html, '<tr>'));
            self::assertStringContainsString('<td>' . $label . '</td>', $html);
            self::assertStringNotContainsString('data-whatsapp', $html);
        }
        $separate = $table('Handy', 'WhatsApp');
        self::assertSame($separate, LegalContactRows::merge($separate, false));
        $disclosure = LegalContactRows::merge($table('Handy', 'WhatsApp', ' extension'), true);
        self::assertSame(2, substr_count($disclosure, '<tr>'));
        self::assertStringContainsString(' extension', $disclosure);
        self::assertStringNotContainsString('data-whatsapp', $disclosure);
        $prose = '<p>' . $mobile . ' or ' . $whatsapp . '</p>';
        self::assertSame($prose, LegalContactRows::merge($prose, true));
        $separateTables = str_replace('</tr><tr>', '</tr></tbody></table><table><tbody><tr>', $separate);
        self::assertStringNotContainsString('data-whatsapp', LegalContactRows::merge($separateTables, true));
    }

    public function testCanonicalContactIdentityUsesTheConfiguredCountryAndRejectsAmbiguousValues(): void
    {
        foreach (['+49 151 5550199', '0049 151 5550199', '0151 5550199', '+49 (0)151 5550199'] as $value) {
            self::assertSame('+491515550199', ContactNumber::canonical($value, 'DE'));
        }
        self::assertSame('+390612345678', ContactNumber::canonical('06 12345678', 'IT'));
        self::assertSame('+48600123456', ContactNumber::canonical('600 123456', 'PL'));
        self::assertNull(ContactNumber::canonical('0151 5550199', 'ZZ'));
        self::assertNull(ContactNumber::canonical('+49 151 5550199 ext. 1', 'DE'));
        self::assertNull(ContactNumber::canonical('not a number', 'DE'));
        self::assertNull(ContactNumber::canonical('', 'DE'));
        self::assertNull(ContactNumber::canonical('+49 123', 'DE'));
    }

    public function testCanonicalContactIdentityMatchesBrowserWhitespace(): void
    {
        $json = file_get_contents(__DIR__ . '/../../../../frontend/libs/core/testing/contact-phone-whitespace.json');
        self::assertIsString($json);
        $values = json_decode($json, true, flags: \JSON_THROW_ON_ERROR);
        self::assertIsArray($values);
        self::assertNotEmpty($values);

        foreach ($values as $value) {
            self::assertIsString($value);
            self::assertSame('+491515550199', ContactNumber::canonical($value, 'DE'));
        }
    }

    /** @return list<string> */
    private function files(): array
    {
        $files = [];

        foreach (new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator(self::ROOT, \FilesystemIterator::SKIP_DOTS)) as $file) {
            $files[] = $file->getPathname();
        }

        return $files;
    }

    private function read(string $locale, string $slug): string
    {
        $text = file_get_contents(self::ROOT . '/' . $locale . '/' . $slug . '.md');
        self::assertIsString($text);

        return $text;
    }
}
