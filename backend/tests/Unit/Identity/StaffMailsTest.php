<?php

declare(strict_types=1);

namespace App\Tests\Unit\Identity;

use App\Core\Identity\Application\StaffMails;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Domain\EmailAddress;
use App\Core\Site\Application\GetOperatorMailFooter;
use App\Core\Site\Application\GetOperatorMailRouting;
use App\Core\Site\Application\GetPublicOperator;
use App\Core\Site\Application\GetSiteBrand;
use App\Core\Site\Application\MailRoutingReader;
use App\Core\Site\Application\OperatorMailFooter;
use App\Core\Site\Application\OperatorRules;
use App\Core\Site\Application\PublicContacts;
use App\Core\Site\Application\ReleasedConditionalFields;
use App\Core\Site\Application\SiteBrand;
use App\Core\Site\Application\SiteBrandReader;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\FilesystemLegalContent;
use App\Tests\Support\MailFooterExample;
use App\Tests\Support\OperatorEdit;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class StaffMailsTest extends TestCase
{
    public function testMailDatesUseTheRecipientLanguageAndTheSiteTimeZoneIncludingSummerTime(): void
    {
        $brand = self::createStub(SiteBrandReader::class);
        $brand->method('__invoke')->willReturn(new SiteBrand('Example', 'en', User::LOCALES, null, null, null, 'Europe/Berlin'));
        $mails = new StaffMails($brand, self::createStub(MailRoutingReader::class), self::createStub(OperatorMailFooter::class));
        $date = new \DateTimeImmutable('2026-12-03 02:37:00 UTC');

        foreach ([
            'en' => '3 Dec 2026',
            'de' => '03.12.2026',
            'pl' => '3 gru 2026',
            'fr' => '3 déc. 2026',
            'es' => '3 dic 2026',
            'nl' => '3 dec 2026',
            'it' => '3 dic 2026',
        ] as $locale => $day) {
            $formatted = $mails->date($date, $locale);
            self::assertStringContainsString($day, $formatted);
            self::assertStringContainsString('3:37', $formatted);
            self::assertStringEndsWith('(Europe/Berlin)', $formatted);
        }
        self::assertStringContainsString('04:37', $mails->date(new \DateTimeImmutable('2026-07-03 02:37:00 UTC'), 'en'));
        self::assertSame('03.12.2026 03:37 (Europe/Berlin)', $mails->accountDate($date));
    }

    public function testStaffAndSystemMailsFreezeTheFooterWithAllAdminLocalesAtCreation(): void
    {
        $operator = MailFooterExample::operator();
        $site = self::createStub(SiteRepository::class);
        $site->method('operator')->willReturn($operator);
        $site->method('settings')->willReturn(new Settings('Example Site', 'en', ['en'], 'UTC'));
        $backend = \dirname(__DIR__, 3);
        $footer = new GetOperatorMailFooter(
            new GetPublicOperator($site, new ReleasedConditionalFields(OperatorRules::fromFile($backend . '/config/operator-rules.yaml'))),
            new PublicContacts($site),
            new FilesystemLegalContent($backend . '/../content'),
            MailFooterExample::modules(),
        );
        $mails = new StaffMails(new GetSiteBrand($site), new GetOperatorMailRouting($site, new MailConfiguration('smtp://mailer:1025', 'env@example.org', '', '', 600)), $footer);
        $user = User::pending('0192f0e4-0000-7000-8000-000000000001', EmailAddress::fromString('anna@example.org'), [Profile::Editorial], 'Anna Müller', 'de', new \DateTimeImmutable());
        $staff = $mails->to($user, 'password-changed', 'change-1');
        $system = $mails->toSystem('password-reset-requests', 'reset-1');

        self::assertSame('de', $staff->locale, 'Staff locale works even when the website only offers English.');
        self::assertSame('Anna Müller', $staff->fields['recipientName']);
        self::assertNotNull($staff->branding->operatorFooter);
        self::assertSame(User::LOCALES, array_keys($staff->branding->operatorFooter->lines));
        self::assertCount(1, $system);
        self::assertEquals($staff->branding->operatorFooter, $system[0]->branding->operatorFooter);
        self::assertSame('en', $system[0]->locale);
        OperatorEdit::apply($operator, legalName: 'Changed later');
        OperatorEdit::apply($operator, publicEmail: 'changed@example.org');

        foreach ([$staff, $system[0]] as $request) {
            $copy = NotificationRequest::fromArray($request->toArray());
            self::assertNotNull($copy->branding->operatorFooter);
            self::assertSame('Example Studio GmbH', $copy->branding->operatorFooter->lines['en'][0]);
            self::assertSame('public@example.com', $copy->branding->operatorFooter->contacts['email']);
        }
        self::assertSame('Changed later', $mails->to($user, 'password-changed', 'change-2')->branding->operatorFooter?->lines['en'][0]);

        $unnamed = User::active('0192f0e4-0000-7000-8000-000000000002', EmailAddress::fromString('unnamed@example.org'), [Profile::Editorial], 'hash', 'de', new \DateTimeImmutable());
        self::assertArrayNotHasKey('recipientName', $mails->to($unnamed, 'password-changed', 'change-3')->fields);
    }
}
