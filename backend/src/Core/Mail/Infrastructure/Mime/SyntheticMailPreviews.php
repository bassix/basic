<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Mime;

use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailPreviews;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Site\Application\OperatorMailFooter;
use App\Core\Site\Application\SiteBrandReader;

/** No intents, repository writes, dispatcher or transport: only synthetic visitor data and released operator data. */
final readonly class SyntheticMailPreviews implements MailPreviews
{
    public function __construct(private MailMessageBuilder $builder, private SiteBrandReader $brand, private OperatorMailFooter $footer, private FieldSealer $sealer, private MailAccounts $accounts)
    {
    }

    public function render(string $template, string $locale): ?array
    {
        $preview = $template;
        $template = self::VARIANTS[$preview] ?? $preview;

        if (!\in_array($template, self::TEMPLATES, true) || !\in_array($locale, self::LOCALES, true)) {
            return null;
        }
        $brand = ($this->brand)();

        if (!$brand instanceof \App\Core\Site\Application\SiteBrand) {
            return null;
        }
        $branding = new BrandingSnapshot($brand->siteName, 'en', self::LOCALES, $brand->themePrimary, $brand->themeSecondary, $brand->themeTertiary, operatorFooter: ($this->footer)(self::LOCALES));
        $fields = match ($template) {
            'account-email-change' => [
                'link'      => $this->sealer->seal('https://example.invalid/admin/email?token=synthetic-preview'),
                'expiresAt' => '03.01.2031 12:00',
            ],
            'account-email-changed'                       => ['date' => '01.01.2031 12:00'],
            'account-reactivated', 'staff-access-granted' => [
                'link' => $this->sealer->seal('https://example.invalid/admin/login'),
            ],
            'account-invitation' => [
                'link'      => $this->sealer->seal('https://example.invalid/admin/invitation?token=synthetic-preview'),
                'expiresAt' => '03.01.2031 12:00',
            ],
            'account-confirm', 'account-exists' => [
                'link' => $this->sealer->seal(
                    'https://example.invalid'
                    . \App\Core\Shared\Application\AccountRoutes::path(
                        $locale,
                        'account-confirm' === $template ? 'confirm' : 'sign-in'
                    )
                    . ('account-confirm' === $template ? '?token=synthetic-preview' : '')
                ),
                'expiresAt' => '01.01.2031 12:00',
            ],
            'account-exists-staff' => [],
            'contact-operator'     => [
                'name'    => 'Alex Example',
                'email'   => 'visitor@example.invalid',
                'subject' => 'Sample enquiry',
                'message' => 'This is a synthetic preview of a contact request.',
            ],

            'password-reset-requests' => 'password-reset-requests' === $preview
                ? ['account' => 'staff@example.invalid']
                : ['account' => 'customer@example.invalid', 'customerOnly' => '1'],
            'newsletter' => [
                'subject'        => 'Example newsletter',
                'markdown'       => "# Example newsletter\n\nThis is a synthetic campaign preview.",
                'unsubscribeUrl' => 'https://example.invalid/' . $locale . '/newsletter/unsubscribe/syntheticpreview0000',
            ],

            'contact-reply' => SyntheticContactReplyExample::forLocale($locale),
            'invitation',
            'password-reset' => [
                'link' => $this->sealer->seal('https://example.invalid/admin/' . (
                    'invitation' === $template ? 'invitation' : 'reset-password'
                ) . '?token=synthetic-preview'),

                'expiresAt' => '2031-01-01 12:00 UTC',
            ],

            'comment-notification' => [
                'post'    => 'Example post',
                'name'    => 'Alex Example',
                'message' => 'This is a synthetic comment awaiting moderation.',
                'path'    => '/admin/comments/01934f00-0000-7000-8000-000000000001',
            ],
            'contact-assignment' => [
                'link'    => $this->sealer->seal('https://example.invalid/admin/contact/requests/synthetic-preview'),
                'name'    => 'Alex Example',
                'subject' => 'Sample enquiry',
            ],

            'newsletter_confirm' => ['link' => $this->sealer->seal('https://example.invalid/' . $locale . '/newsletter/confirm/syntheticpreview0000')],

            default => [],
        };
        $role = match ($template) {
            'contact-operator', 'comment-notification'                                    => 'operator',
            'contact-confirmation'                                                        => 'visitor',
            'contact-reply'                                                               => 'visitor',
            'newsletter_confirm', 'newsletter'                                            => 'visitor',
            'password-reset-requests'                                                     => 'system',
            'account-confirm', 'account-exists', 'account-exists-staff', 'account-closed' => 'customer',
            default                                                                       => 'staff',
        };

        if ('staff' === $role) {
            $fields['recipientName'] = 'Alex Example';
        }

        $account = $this->accounts->current();

        return $this->builder->render(new NotificationRequest($template, 'preview', $role, 'recipient@example.invalid', $locale, $branding, $fields), ['replyMode' => $account?->replyMode() ?? 'allowed', 'signature' => $account?->signature() ?? []]);
    }
}
