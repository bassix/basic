<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Application\OperatorDelivery;
use App\Core\Site\Application\MailRoutingReader;
use App\Core\Site\Application\OperatorMailFooter;
use App\Core\Site\Application\OperatorMailRouting;
use App\Core\Site\Application\SiteBrandReader;

/**
 * Mail requests of the identity flows (R-32-11): the branding of the site with the seven admin languages, so a mail to a
 * staff member follows `User.locale` even where the website offers fewer languages; notices to `systemRecipients` go out
 * in the site's default language. Fields are plaintext; the recipients are resolved now and travel with the request.
 */
final readonly class StaffMails
{
    /** These notices must carry no account ownership marker (R-95-15). */
    public const array NEUTRAL_NOTICES = [
        RequestPasswordReset::MAIL,
        'account-exists',
        'account-exists-staff',
    ];

    /** A mail to an address nobody has proven yet names nobody: no greeting by name, no name next to the address (issue 2832). */
    public const array UNPROVEN_ADDRESS = ['account-email-change'];

    public function __construct(private SiteBrandReader $brand, private MailRoutingReader $routing, private OperatorMailFooter $footer, private OperatorDelivery $delivery = new OperatorDelivery())
    {
    }

    /** @param array<string, string> $fields */
    public function to(User $user, string $occasion, string $recordId, array $fields = [], ?string $recipient = null): NotificationRequest
    {
        unset($fields['accountOwnerId']);

        $neutral = \in_array($occasion, self::NEUTRAL_NOTICES, true)
            || ('account-closed' === $occasion && !isset($fields['closedAt']));

        if (!$neutral) {
            $fields['accountOwnerId'] = $user->id;
        }
        $recipientName = \in_array($occasion, self::UNPROVEN_ADDRESS, true) ? null : $user->displayName();

        if (null !== $recipientName) {
            $fields['recipientName'] = $recipientName;
        } else {
            unset($fields['recipientName']);
        }

        $staffProfiles = array_filter($user->profiles(), static fn (Profile $profile): bool => Profile::Customer !== $profile);
        $passwordNotice = \in_array($occasion, [ResetPassword::NOTICE, ChangeOwnPassword::NOTICE, 'account-email-changed'], true);

        if ($passwordNotice && [] === $staffProfiles) {
            $fields['customerOnly'] = '1';
        }

        return new NotificationRequest(
            $occasion,
            $recordId,
            \in_array(Profile::Customer, $user->profiles(), true) ? 'customer' : 'staff',
            $recipient ?? $user->email()->value,
            $user->locale(),
            $this->branding(),
            $fields
        );
    }

    /**
     * A mail to the holder of an account of an area whose accounts are not staff accounts (plan 31, section 11): the
     * same branding and occasions, addressed by what the area knows of its holder. The holder is never staff, so the
     * notices about a password or an address close as they do for a customer of today. A mail to an address nobody
     * has proven yet names nobody here too, whatever name the area passes.
     *
     * @param array<string, string> $fields
     */
    public function toHolder(string $accountId, string $address, ?string $name, string $locale, string $occasion, string $recordId, array $fields = []): NotificationRequest
    {
        unset($fields['accountOwnerId'], $fields['recipientName']);

        if (!\in_array($occasion, self::NEUTRAL_NOTICES, true) && ('account-closed' !== $occasion || isset($fields['closedAt']))) {
            $fields['accountOwnerId'] = $accountId;
        }

        if (null !== $name && !\in_array($occasion, self::UNPROVEN_ADDRESS, true)) {
            $fields['recipientName'] = $name;
        }

        if (\in_array($occasion, [ResetPassword::NOTICE, ChangeOwnPassword::NOTICE, 'account-email-changed'], true)) {
            $fields['customerOnly'] = '1';
        }

        return new NotificationRequest($occasion, $recordId, 'customer', $address, $locale, $this->branding(), $fields);
    }

    /**
     * One request per valid `systemRecipients` address; production records a failure when none are configured.
     *
     * @param array<string, string> $fields
     *
     * @return list<NotificationRequest>
     */
    public function toSystem(string $occasion, string $recordId, array $fields = []): array
    {
        $routing = ($this->routing)();
        $branding = $this->branding();
        $addresses = array_filter($routing instanceof OperatorMailRouting ? $routing->systemRecipients : [], MailConfiguration::isAddress(...));

        if ([] === $addresses) {
            return $this->delivery->missing($occasion, $recordId, 'system', $branding);
        }

        return array_values(array_map(static fn (string $address): NotificationRequest => new NotificationRequest($occasion, $recordId, 'system', $address, $branding->defaultLocale, $branding, $fields), $addresses));
    }

    /** Same locale-aware date style as the operator's contact reply, with the site's named time zone. */
    public function date(\DateTimeImmutable $date, string $locale): string
    {
        $brand = ($this->brand)() ?? throw new \LogicException('The site settings row is missing; run the seed.');
        $language = 'en' === $locale ? 'en_GB' : $locale;
        $formatter = new \IntlDateFormatter($language, \IntlDateFormatter::MEDIUM, \IntlDateFormatter::SHORT, $brand->timezone);
        $formatted = $formatter->format($date);

        return false === $formatted ? throw new \LogicException('Cannot format the mail date.') : $formatted . ' (' . $brand->timezone . ')';
    }

    /** The account address-change spec fixes numeric dates and 24-hour times in every language. */
    public function accountDate(\DateTimeImmutable $date): string
    {
        $brand = ($this->brand)() ?? throw new \LogicException('The site settings row is missing; run the seed.');

        return $date->setTimezone(new \DateTimeZone($brand->timezone))->format('d.m.Y H:i') . ' (' . $brand->timezone . ')';
    }

    private function branding(): BrandingSnapshot
    {
        $brand = ($this->brand)() ?? throw new \LogicException('The site settings row is missing; run the seed.');

        return new BrandingSnapshot($brand->siteName, $brand->defaultLocale, User::LOCALES, $brand->themePrimary, $brand->themeSecondary, $brand->themeTertiary, operatorFooter: ($this->footer)(User::LOCALES));
    }
}
