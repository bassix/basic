<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Site\Application\OperatorMailFooter;
use App\Core\Site\Application\SiteBrandReader;

/** Starts the double opt-in of a subscriber that was imported: a fresh token and the confirmation mail for it (R-30-13, R-30-22). */
final readonly class ConfirmationMails
{
    public function __construct(
        private NewsletterTokens $tokens,
        private SiteBrandReader $brand,
        private OperatorMailFooter $footer,
        private FieldSealer $sealer,
        private Clock $clock,
    ) {
    }

    /** Changes the subscriber (token hash, mail count) and returns the mail to dispatch; the caller stores both. */
    public function prepare(Subscriber $subscriber): NotificationRequest
    {
        $brand = ($this->brand)() ?? throw new \LogicException('The site settings row is missing; run the seed.');
        $token = $this->tokens->issueConfirmation();
        $subscriber->requestConsent($token['hash'], $subscriber->locale(), $subscriber->textVersion(), $this->clock->now());

        return new NotificationRequest(
            SubscribeToNewsletter::MAIL,
            Subscriber::recordId($subscriber->id, $subscriber->mailsSent()),
            'visitor',
            $subscriber->email,
            $subscriber->locale(),
            new BrandingSnapshot($brand->siteName, $brand->defaultLocale, $brand->locales, $brand->themePrimary, $brand->themeSecondary, $brand->themeTertiary, operatorFooter: ($this->footer)($brand->locales)),
            ['link' => $this->sealer->seal($this->tokens->confirmationLink($subscriber->locale(), $token['raw']))],
        );
    }
}
