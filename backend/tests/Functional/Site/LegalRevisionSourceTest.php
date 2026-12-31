<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Newsletter\Application\NewsletterPrivacyOffer;
use App\Core\Shared\Application\LegalMarkdown;
use App\Core\Shared\Application\MarkdownRenderer;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\NewsletterAvailability;
use App\Core\Shared\Application\ProjectPrivacy;
use App\Core\Shared\Application\ProjectRetention;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Infrastructure\Markdown\CommonMarkComments;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Application\GetLegalPage;
use App\Core\Site\Application\GetPublicOperator;
use App\Core\Site\Application\Placeholders;
use App\Core\Site\Application\PreviewLegalDocument;
use App\Core\Site\Application\PrivacySectionVisibility;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\DoctrineLegalRevisions;
use App\Core\Site\Infrastructure\Persistence\FilesystemLegalContent;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Core\Site\Infrastructure\ProjectPrivacyWarmer;
use App\Tests\Support\CanaryOperator;
use App\Tests\Support\SettingsEdit;
use App\Tests\Support\StarterModules;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\TestWith;
use Psr\Log\NullLogger;
use Symfony\Contracts\HttpClient\HttpClientInterface;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * SR-07, public delivery: the published revision is the source when it exists, the file stays the source otherwise, and a
 * draft reaches no response, header or cache validator.
 */
final class LegalRevisionSourceTest extends ApiTestCase
{
    private const array PAGES = ['legal-notice', 'privacy', 'terms'];

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    /** Without a published revision every page of every locale equals what the file source alone produces (the state before SR-07). */
    public function testWithoutAPublishedRevisionThePagesAreByteIdenticalToTheFileSource(): void
    {
        $client = self::createClient();
        $this->seed(terms: true);

        // A draft of every kind and locale must not change this either.
        foreach (self::PAGES as $slug) {
            foreach (Settings::LOCALES as $locale) {
                $this->revisions()->addDraft('legal-notice' === $slug ? 'imprint' : $slug, $locale, 'Draft ' . $slug, 'Draft body', 'author', new \DateTimeImmutable());
            }
        }
        $fileOnly = new GetLegalPage(
            self::getContainer()->get(FilesystemLegalContent::class),
            self::getContainer()->get(Placeholders::class),
            $this->legalMarkdown(),
            self::getContainer()->get(SiteRepository::class),
            new PrivacySectionVisibility([self::getContainer()->get(NewsletterPrivacyOffer::class)]),
            self::getContainer()->get(GetPublicOperator::class),
        );
        $compared = 0;

        foreach (self::PAGES as $slug) {
            foreach ([...Settings::LOCALES, 'xx'] as $locale) {
                $expected = $fileOnly($locale, $slug);
                $response = $this->get($client, '/api/legal/' . $locale . '/' . $slug);

                if (null === $expected) {
                    self::assertSame(404, $response->getStatusCode(), $locale . '/' . $slug);

                    continue;
                }
                self::assertSame(200, $response->getStatusCode(), $locale . '/' . $slug);
                $body = $response->toArray();
                self::assertSame($expected, array_intersect_key($body, $expected), $locale . '/' . $slug);
                self::assertStringNotContainsString('Draft', $response->getContent());
                ++$compared;
            }
        }
        self::assertGreaterThanOrEqual(3, $compared);
    }

    public function testNewsletterMarkersFollowAvailabilityInRevisionsAndPreviewAndLeaveOverridesUntouched(): void
    {
        $client = self::createClient();
        $client->getKernelBrowser()->disableReboot();
        $this->seed();
        $available = false;
        $availability = $this->createMock(NewsletterAvailability::class);
        $availability->expects(self::atLeastOnce())->method('canSend')->willReturnCallback(static function () use (&$available): bool { return $available; });
        self::getContainer()->set(NewsletterAvailability::class, $availability);
        $body = "Always visible.\n\n<!-- section:newsletter -->\n\n## Newsletter\n\nConsent proof.\n\n<!-- section:customers -->\n\nNested wording.\n\n<!-- /section:customers -->\n\n<!-- /section:newsletter -->";
        $this->publish('privacy', 'en', 'Privacy', $body);
        $renderer = self::getContainer()->get(GetLegalPage::class);
        $etag = null;

        foreach ([false, true] as $available) {
            $response = $this->get($client, '/api/legal/en/privacy');
            $page = $response->toArray();
            self::assertSame($available, str_contains($page['bodyHtml'], 'Consent proof.'));
            self::assertSame($available, str_contains($page['bodyHtml'], 'Nested wording.'));
            self::assertStringNotContainsString('section:newsletter', $page['bodyHtml']);
            self::assertStringContainsString('Always visible.', $page['bodyHtml']);
            self::assertSame($page['bodyHtml'], $renderer->render('en', 'privacy', "# Privacy\n\n" . $body, new \DateTimeImmutable())['bodyHtml'] ?? null, 'Admin previews use the same renderer.');
            self::assertStringContainsString('Unmarked override', $renderer->render('en', 'privacy', "# Privacy\n\nUnmarked override", new \DateTimeImmutable())['bodyHtml'] ?? '');
            self::assertNotSame($etag, $response->getHeaders()['etag'][0]);
            $etag = $response->getHeaders()['etag'][0];
        }
    }

    /** #3091: every marker of the shipped texts loses its end in turn, also while what the markers enclose is switched off. */
    public function testAMarkerThatLostItsEndHidesNoWordOfTheShippedTexts(): void
    {
        self::createClient();
        $this->seed();
        $files = glob(__DIR__ . '/../../../../content/legal/*/privacy.md');
        self::assertIsArray($files);
        self::assertCount(7, $files);
        $sections = [ModuleRegistry::NEWSLETTER, ModuleRegistry::COMMENTS, ModuleRegistry::CUSTOMERS, ModuleRegistry::CUSTOMER_ACCOUNT];

        foreach ($files as $number => $file) {
            $text = (string) file_get_contents($file);
            self::assertGreaterThan(5, preg_match_all('~<!-- /?(?:cookie-notice|section:[a-z]+) -->~', $text, $markers));
            // Everything the text says, whatever is switched on.
            $words = $this->words($this->body(str_replace($markers[0], '', $text), false));

            // All off in every language; in the first also all on, and one off after the other.
            foreach (0 === $number ? [$sections, [], ...array_chunk($sections, 1)] : [$sections] as $off) {
                $this->switchSections($sections, $off);

                foreach (0 === $number ? ['-->', ' -->', '->', '>'] : ['-->'] as $end) {
                    foreach ($markers[0] as $marker) {
                        foreach ([false, true] as $template) {
                            $left = $this->words($this->body(str_replace($marker, substr($marker, 0, -\strlen($end)), $text), $template));
                            $lost = array_filter($words, static fn (int $times, string $word): bool => $times > ($left[$word] ?? 0), \ARRAY_FILTER_USE_BOTH);
                            self::assertSame([], $lost, $file . ', ' . $marker . ' without ' . $end . ', off: ' . implode(' ', $off));
                        }
                    }
                }
            }
        }
    }

    /** Without its end the first opening would find the end of the second section, and what stands between them would go with both. */
    public function testATextBetweenTwoSectionsThatAreOffStaysOnThePageAndInThePreview(): void
    {
        $client = self::createClient();
        $client->disableReboot();
        $this->seed();
        $this->switchSections([ModuleRegistry::NEWSLETTER], [ModuleRegistry::NEWSLETTER]);
        $good = "Above.\n\n<!-- section:newsletter -->\nFirst.\n<!-- /section:newsletter -->\n\nMandatory.\n\n<!-- section:newsletter -->\nSecond.\n<!-- /section:newsletter -->\n\nBelow.";

        foreach ([[$good, false], [preg_replace('~(/section:newsletter) -->~', '$1', $good, 1), true]] as [$body, $damaged]) {
            self::assertIsString($body);
            $draft = $this->revisions()->addDraft('privacy', 'en', 'Privacy', $body, 'author', new \DateTimeImmutable());
            $preview = self::getContainer()->get(PreviewLegalDocument::class)($draft->id);
            $this->revisions()->publish($draft->id, 1, new \DateTimeImmutable());
            $page = $this->get($client, '/api/legal/en/privacy')->toArray();

            self::assertNotNull($preview);
            self::assertSame($damaged, $preview['damagedComment']);
            self::assertArrayNotHasKey('damagedComment', $page);

            foreach ([$preview['bodyHtml'], $page['bodyHtml']] as $html) {
                self::assertStringContainsString('Mandatory.', $html);
                self::assertStringContainsString('Below.', $html);
                self::assertSame($damaged, str_contains($html, 'First.'), 'Only a text without damage hides what is off.');
                self::assertSame($damaged, str_contains($html, 'Second.'));
            }
        }
    }

    /** A section of a project is a text of its own behind the draft, so its damage is not in the text the editor holds. */
    public function testASectionOfAProjectIsAcceptedAndShownAlsoWithADamagedComment(): void
    {
        self::createClient();
        $this->seed();
        $id = 'project_services';
        $draft = $this->revisions()->addDraft('privacy', 'en', 'Privacy', 'Good text. <!-- remark -->', 'author', new \DateTimeImmutable());

        foreach (['Last words <!-- remark -->' => false, "Support\n\n<!-- remark\n\nLast words" => true, "<!-- remark\n\nLast words" => true] as $section => $damaged) {
            $projects = $this->projectPrivacy($id, $section);
            new ProjectPrivacyWarmer($projects)->warmUp('unused');
            $isActive = false;
            $states = self::createStub(ModuleStates::class);
            $states->method('active')->willReturnCallback(static function () use (&$isActive): bool {
                return $isActive;
            });
            $states->method('save')->willReturnCallback(static function (string $module, bool $active) use (&$isActive): void {
                $isActive = $active;
            });
            $modules = new ModuleGate([$id => ['fragment' => ['provider' => [], 'personal_data' => true, 'probe' => ProjectRetention::class]] + StarterModules::effective()['statistics']], $states, new NullLogger(), projects: $projects);
            $modules->change($id, true);
            self::assertTrue($modules->isActive($id));
            $page = new GetLegalPage(
                self::getContainer()->get(FilesystemLegalContent::class),
                self::getContainer()->get(Placeholders::class),
                $this->legalMarkdown(),
                self::getContainer()->get(SiteRepository::class),
                new PrivacySectionVisibility([], $modules, projects: $projects),
                self::getContainer()->get(GetPublicOperator::class),
            );
            $preview = new PreviewLegalDocument($this->revisions(), $page)($draft->id);
            $public = $page('en', 'privacy');

            self::assertNotNull($preview);
            self::assertNotNull($public);
            self::assertSame($damaged, $preview['damagedComment']);

            foreach ([$preview['bodyHtml'], $public['bodyHtml']] as $html) {
                self::assertStringContainsString('Last words', $html);
                self::assertSame($damaged, str_contains($html, '&lt; !--  remark'));
            }
        }
    }

    #[TestWith(['<!-- only a remark -->'])]
    #[TestWith([" \n\n<!-- one -->\n\n<!-- two -->\n"])]
    #[TestWith([" \n\t\n"])]
    public function testASectionOfAProjectThatShowsNothingIsRefused(string $section): void
    {
        $projects = $this->projectPrivacy('project_services', $section);
        self::assertFalse($projects->hasDisclosure('project_services'));
        $this->expectException(\InvalidArgumentException::class);
        new ProjectPrivacyWarmer($projects)->warmUp('unused');
    }

    public function testAPublishedRevisionIsServedAndOnlyForItsKindAndLocale(): void
    {
        $client = self::createClient();
        $this->seed();
        $this->publish('privacy', 'en', 'Runtime privacy', "Runtime body for **bold** {{operator.public.legalName}}.\n");

        $page = $this->get($client, '/api/legal/en/privacy')->toArray();

        self::assertSame(['privacy', 'en', 'Runtime privacy'], [$page['slug'], $page['locale'], $page['title']]);
        self::assertStringContainsString('<strong>', $page['bodyHtml']);
        self::assertStringNotContainsString('{{', $page['bodyHtml']);
        self::assertStringContainsString('Demo Studio GmbH', $page['bodyHtml'], 'The allowed placeholder resolves in a revision.');
        self::assertStringNotContainsString('Privacy (fixture)', json_encode($page, \JSON_THROW_ON_ERROR));
        self::assertSame('Legal notice of Demo Studio GmbH', $this->get($client, '/api/legal/en/legal-notice')->toArray()['title'], 'Another kind keeps its file.');
    }

    /** The fallback is explicit: the requested locale (revision, then file) first, and only then `en` (revision, then file). */
    public function testTheLocaleFallbackOrder(): void
    {
        $client = self::createClient();
        $this->seed();
        $this->publish('privacy', 'en', 'English revision', 'English body');
        $this->publish('imprint', 'en', 'English imprint revision', 'English imprint body');

        // No German privacy file or revision: the English revision serves, and `locale` says so.
        $privacy = $this->get($client, '/api/legal/de/privacy')->toArray();
        self::assertSame(['en', 'English revision'], [$privacy['locale'], $privacy['title']]);
        // A German file of the same page beats the English revision.
        $imprint = $this->get($client, '/api/legal/de/legal-notice')->toArray();
        self::assertSame('de', $imprint['locale']);
        self::assertStringNotContainsString('English imprint', json_encode($imprint, \JSON_THROW_ON_ERROR));
        // A German revision beats the German file.
        $this->publish('imprint', 'de', 'Deutsches Impressum', 'Deutscher Text');
        self::assertSame(['de', 'Deutsches Impressum'], [$this->get($client, '/api/legal/de/legal-notice')->toArray()['locale'], $this->get($client, '/api/legal/de/legal-notice')->toArray()['title']]);
        // An unknown locale is served as `en`.
        self::assertSame('English revision', $this->get($client, '/api/legal/xx/privacy')->toArray()['title']);
    }

    public function testADraftNeverLeaksIntoAnyResponseHeaderOrValidator(): void
    {
        $client = self::createClient();
        $this->seed();
        $before = $this->get($client, '/api/legal/en/privacy');
        $draft = $this->revisions()->addDraft('privacy', 'en', 'DRAFTTITLE-9f3a', 'DRAFTBODY-9f3a {{site.name}}', 'author', new \DateTimeImmutable());
        $this->revisions()->reviseDraft($draft->id, $draft->lockVersion, 'DRAFTTITLE-9f3a', 'DRAFTBODY-9f3a edited', new \DateTimeImmutable());
        $after = $this->get($client, '/api/legal/en/privacy');
        $conditional = $this->get($client, '/api/legal/en/privacy', ['If-None-Match' => $before->getHeaders()['etag'][0]]);

        self::assertSame($before->getContent(), $after->getContent());
        self::assertSame($before->getHeaders()['etag'], $after->getHeaders()['etag']);
        self::assertSame($before->getHeaders()['cache-control'], $after->getHeaders()['cache-control']);
        self::assertSame(304, $conditional->getStatusCode(), 'The validator of the file page still matches: a draft changes nothing a cache holds.');

        foreach (['/api/legal/en/privacy', '/api/legal/de/privacy', '/api/legal/xx/privacy', '/api/docs.jsonopenapi'] as $url) {
            $response = $this->get($client, $url);
            self::assertStringNotContainsString('DRAFT', $response->getContent(false) . json_encode($response->getHeaders(false), \JSON_THROW_ON_ERROR), $url);
        }
    }

    public function testPublishingChangesTheValidatorAndTheNextPublishReplacesThePage(): void
    {
        $client = self::createClient();
        $this->seed();
        $before = $this->get($client, '/api/legal/en/privacy')->getHeaders()['etag'][0];
        $this->publish('privacy', 'en', 'First', 'First body');
        $first = $this->get($client, '/api/legal/en/privacy');
        $this->publish('privacy', 'en', 'Second', 'Second body');
        $second = $this->get($client, '/api/legal/en/privacy');

        self::assertNotSame($before, $first->getHeaders()['etag'][0]);
        self::assertSame('Second', $second->toArray()['title']);
        self::assertSame(200, $this->get($client, '/api/legal/en/privacy', ['If-None-Match' => $first->getHeaders()['etag'][0]])->getStatusCode());
    }

    public function testTheTermsSwitchStillDecides(): void
    {
        $client = self::createClient();
        $this->seed();
        $this->publish('terms', 'en', 'Runtime terms', 'Runtime terms body');

        self::assertSame(404, $this->get($client, '/api/legal/en/terms')->getStatusCode(), 'Off stays 404 even with a published revision.');
        self::assertSame(404, $this->get($client, '/api/legal/de/terms')->getStatusCode());

        $this->switchTerms(true);
        $page = $this->get($client, '/api/legal/en/terms');
        self::assertSame(200, $page->getStatusCode());
        self::assertSame('Runtime terms', $page->toArray()['title']);
        self::assertSame('no-cache', array_map(trim(...), explode(',', $page->getHeaders()['cache-control'][0]))[0] ?? null);
    }

    /** XSS and private placeholders in revision content are as inert as in the file templates. */
    public function testRevisionContentCannotInjectMarkupOrReadPrivateData(): void
    {
        $client = self::createClient();
        $canary = CanaryOperator::create();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($canary->operator);
        $em->persist(new Settings('Basic Demo', 'en', ['en', 'de'], 'Europe/Berlin', legalTerms: true));
        $em->flush();
        $body = <<<'MD'
            <script>alert(1)</script> <img src=x onerror=alert(2)> [bad](javascript:alert(3)) <a href="data:text/html;base64,AAAA">d</a>

            <iframe src="https://evil.invalid"></iframe> <style>body{display:none}</style>

            {{operator.fromAddress}} {{operator.contactRecipients}} {{operator.internal.note}} {{operator.public.legalName}}
            MD;
        $this->publish('imprint', 'en', 'Title <script>alert(4)</script>', $body);

        $response = $this->get($client, '/api/legal/en/legal-notice');
        $json = $response->getContent();
        $html = $response->toArray()['bodyHtml'];

        foreach (['<script', '<iframe', '<style', 'onerror', 'data:text', 'alert(1', 'alert(2'] as $needle) {
            self::assertStringNotContainsStringIgnoringCase($needle, $html, $needle);
        }
        // Markdown syntax within a raw HTML block stays text; only an active destination would be unsafe.
        $document = \Dom\HTMLDocument::createFromString($html, \LIBXML_NOERROR);
        self::assertCount(0, $document->querySelectorAll('[href], [src]'));
        self::assertStringContainsString('[bad](javascript:alert(3))', $document->body->textContent ?? '');
        self::assertStringNotContainsString('<', $response->toArray()['title'], 'The title is plain text.');

        foreach ($canary->hidden as $hidden) {
            foreach ([$hidden, strrev($hidden), base64_encode($hidden), strrev(base64_encode($hidden))] as $form) {
                self::assertStringNotContainsString($form, $json);
            }
        }
        self::assertStringContainsString($canary->operator->legalName, $html, 'The allowed placeholder still resolves.');
    }

    private function revisions(): DoctrineLegalRevisions
    {
        return new DoctrineLegalRevisions(self::getContainer()->get(Connection::class));
    }

    private function publish(string $kind, string $locale, string $title, string $body): void
    {
        $draft = $this->revisions()->addDraft($kind, $locale, $title, $body, 'author', new \DateTimeImmutable('2026-11-05T10:00:00Z'));
        $this->revisions()->publish($draft->id, $draft->lockVersion, new \DateTimeImmutable('2026-11-05T11:00:00Z'));
    }

    private function seed(bool $terms = false): void
    {
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->get(OperatorSeeder::class)->seed();

        if ($terms) {
            $this->switchTerms(true);
        }
    }

    private function switchTerms(bool $on): void
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $settings = $em->find(Settings::class, 1);
        self::assertInstanceOf(Settings::class, $settings);
        SettingsEdit::apply($settings, legalTerms: $on);
        $em->flush();
    }

    /** @param array<string, string> $headers */
    private function get(HttpClientInterface $client, string $url, array $headers = []): ResponseInterface
    {
        return $client->request('GET', $url, ['headers' => $headers + ['Accept' => 'application/json']]);
    }

    private function legalMarkdown(): LegalMarkdown
    {
        return new LegalMarkdown(self::getContainer()->get(MarkdownRenderer::class), new CommonMarkComments());
    }

    private function projectPrivacy(string $id, string $section): ProjectPrivacy
    {
        return new ProjectPrivacy(new SiteLanguages(['en']), $this->legalMarkdown(), [$id => ['texts' => ['en' => $section], 'providers' => []]], [$id => self::createStub(ProjectRetention::class)]);
    }

    /**
     * @param list<string> $modules
     * @param list<string> $off
     */
    private function switchSections(array $modules, array $off): void
    {
        foreach ($modules as $module) {
            self::getContainer()->get(ModuleStates::class)->save($module, !\in_array($module, $off, true));
        }
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->find(Settings::class, 1)?->changeCookieNotice([] === $off, []);
        $em->flush();
    }

    private function body(string $markdown, bool $template): string
    {
        $page = self::getContainer()->get(GetLegalPage::class)->render('en', 'privacy', $markdown, new \DateTimeImmutable(), template: $template);

        return $page['bodyHtml'] ?? '';
    }

    /** @return array<string, int> */
    private function words(string $html): array
    {
        preg_match_all('/[\pL\d]+/u', strip_tags($html), $found);

        return array_count_values($found[0]);
    }
}
