<?php

declare(strict_types=1);

namespace App\Tests\Integration\Contact;

use App\Core\Contact\Application\PlanContactMails;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Mime\MailMessageBuilder;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Site\Domain\Settings;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Mime\Email;

/**
 * The 28 contact mail templates (R-31-03, R-95-52, R-95-53) render with `strict_variables` in every locale: one-line
 * subject, the operator mail with every field complete, a plain text part without HTML, and English for an unsupported
 * locale.
 */
#[Group('critical')]
final class ContactMailTemplatesTest extends KernelTestCase
{
    private const array FIELDS = ['name' => 'Ada Lovelace', 'email' => 'ada@example.net', 'subject' => 'Engines', 'message' => "First line\nSecond line"];
    private const array GREETINGS = ['en' => 'Hello', 'de' => 'Guten Tag', 'pl' => 'Dzień dobry', 'fr' => 'Bonjour', 'es' => 'Hola', 'nl' => 'Goedendag', 'it' => 'Buongiorno'];

    /** @return iterable<string, array{string, string}> */
    public static function templates(): iterable
    {
        foreach (Settings::LOCALES as $locale) {
            foreach ([PlanContactMails::OPERATOR, PlanContactMails::CONFIRMATION] as $occasion) {
                yield $occasion . '.' . $locale => [$occasion, $locale];
            }
        }
    }

    /** @return iterable<string, array{string}> */
    public static function locales(): iterable
    {
        foreach (Settings::LOCALES as $locale) {
            yield $locale => [$locale];
        }
    }

    #[DataProvider('templates')]
    public function testEveryTemplateRendersInItsLocale(string $occasion, string $locale): void
    {
        $operator = PlanContactMails::OPERATOR === $occasion;
        $message = $operator ? str_repeat('A long message keeps every character. ', 140) . "\nlast-line-canary" : '';
        $email = $this->render($occasion, $locale, $operator ? ['message' => $message] + self::FIELDS : self::FIELDS);
        $subject = (string) $email->getSubject();
        $text = (string) $email->getTextBody();
        $html = (string) $email->getHtmlBody();

        self::assertDoesNotMatchRegularExpression('/[\r\n]/', $subject);
        self::assertStringEndsWith(' – Example Site', $subject);
        self::assertStringContainsString('<html lang="' . $locale . '">', $html, 'The leaf of the locale, not the fallback.');
        self::assertDoesNotMatchRegularExpression('/<[a-z\/!]/i', $text, 'The text part holds no HTML.');
        self::assertStringNotContainsString('{{', $html . $text);
        self::assertStringContainsString(self::GREETINGS[$locale] . ',', $text);
        self::assertStringContainsString(self::GREETINGS[$locale] . ',', strip_tags($html));

        if ($operator) {
            self::assertStringContainsString($message, $text, 'The complete message, no truncation (31-5).');
            self::assertStringContainsString('last-line-canary', $html);
            self::assertStringNotContainsString(self::GREETINGS[$locale] . ' Ada Lovelace,', $text . strip_tags($html), 'The request sender is not the operator receiving this mail.');

            foreach (['Ada Lovelace', 'ada@example.net', 'Engines'] as $field) {
                self::assertStringContainsString($field, $text);
                self::assertStringContainsString($field, strip_tags($html));
            }
        } else {
            foreach (self::FIELDS as $field) {
                self::assertStringNotContainsString($field, strip_tags($html) . $text, 'No request fields in the confirmation (R-95-19).');
            }
        }

        if ('en' !== $locale) {
            self::assertNotSame($this->render($occasion, 'en', $operator ? self::FIELDS : [])->getSubject(), $subject, 'Translated, not English.');
        }
    }

    public function testAnUnsetSubjectShowsATranslatedPlaceholder(): void
    {
        $fields = ['subject' => ''] + self::FIELDS;

        self::assertStringContainsString('Betreff: (kein Betreff)', (string) $this->render(PlanContactMails::OPERATOR, 'de', $fields)->getTextBody());
        self::assertStringContainsString('(sans objet)', (string) $this->render(PlanContactMails::OPERATOR, 'fr', $fields)->getHtmlBody());
    }

    public function testAnUnsupportedLocaleFallsBackToEnglish(): void
    {
        $email = $this->render(PlanContactMails::OPERATOR, 'sv', self::FIELDS);

        self::assertSame('New contact request – Example Site', $email->getSubject());
        self::assertStringContainsString('<html lang="sv">', (string) $email->getHtmlBody());
        self::assertStringContainsString('Subject: Engines', (string) $email->getTextBody());
    }

    public function testAVisitorTextThatLooksSealedIsSentAsItIs(): void
    {
        $message = 'sealed:v1:This is a valid contact message.';
        $email = $this->render(PlanContactMails::OPERATOR, 'en', ['message' => $message] + self::FIELDS);

        self::assertStringContainsString($message, (string) $email->getTextBody());
    }

    #[DataProvider('locales')]
    public function testStaffSalutationUsesTheFullExplicitNameAndEscapesItInHtml(string $locale): void
    {
        $email = $this->render('password-changed', $locale, ['recipientName' => 'Ada <script>canary</script>']);
        $html = (string) $email->getHtmlBody();
        $text = (string) $email->getTextBody();
        $greeting = self::GREETINGS[$locale];

        self::assertStringContainsString($greeting . ' Ada &lt;script&gt;canary&lt;/script&gt;,', $html);
        self::assertStringContainsString($greeting . ' Ada <script>canary</script>,', $text);
        self::assertStringNotContainsString('<script>canary</script>', $html);
    }

    /** @param array<string, string> $fields */
    private function render(string $occasion, string $locale, array $fields): Email
    {
        // `sv` is a locale of the snapshot without a template: the builder falls back to the English leaf.
        $branding = new BrandingSnapshot('Example Site', 'en', [...Settings::LOCALES, 'sv'], '#112233');
        $role = PlanContactMails::OPERATOR === $occasion ? 'operator' : 'visitor';
        $request = new NotificationRequest($occasion, 'request-1', $role, 'office@example.com', $locale, $branding, $fields, 'operator' === $role ? 'ada@example.net' : null);
        $intent = MailIntent::queue($occasion, 'request-1', $role, 'office@example.com', ['request' => $request->toArray(), 'sender' => ['from' => 'noreply@example.com']], new \DateTimeImmutable());
        $builder = self::getContainer()->get(MailMessageBuilder::class);
        self::assertInstanceOf(MailMessageBuilder::class, $builder);

        return $builder->build($intent)->email;
    }
}
