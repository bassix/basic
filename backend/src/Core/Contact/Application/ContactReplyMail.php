<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Contact\Domain\ContactRequest;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Domain\ComposedText;
use App\Core\Site\Application\OperatorMailFooter;
use App\Core\Site\Application\SiteBrandReader;

final readonly class ContactReplyMail
{
    public function __construct(private SiteBrandReader $brand, private OperatorMailFooter $footer)
    {
    }

    public static function quoted(string $message): string
    {
        return '> ' . str_replace("\n", "\n> ", str_replace(["\r\n", "\r"], "\n", $message));
    }

    /** A null quote keeps an already composed historical body (outbox resend); send/preview pass an explicit choice. */
    public function request(ContactRequest $contact, string $replyId, string $message, ?bool $quote = null): NotificationRequest
    {
        $brand = ($this->brand)() ?? throw new \LogicException('The site settings row is missing.');
        $branding = new BrandingSnapshot($brand->siteName, $brand->defaultLocale, array_values(array_unique([...$brand->locales, $contact->locale])), $brand->themePrimary, $brand->themeSecondary, $brand->themeTertiary, operatorFooter: ($this->footer)(array_values(array_unique([...$brand->locales, $contact->locale]))));
        $topic = trim(str_replace(["\r", "\n"], ' ', $contact->subject ?? ''));

        // A subjectless enquiry still has a useful, bounded topic. The bounded topic cannot add transport headers.
        if ('' === $topic) {
            $split = preg_split('/\s+/u', trim($contact->message));
            $words = false === $split ? [] : $split;
            $topic = implode(' ', \array_slice($words, 0, 8));
        }
        $attribution = '';

        if (true === $quote) {
            $date = new \IntlDateFormatter($contact->locale, \IntlDateFormatter::MEDIUM, \IntlDateFormatter::SHORT, $brand->timezone)->format($contact->createdAt);
            $attribution = strtr(match ($contact->locale) {
                'de'    => 'Am {date} schrieb {name}:',
                'fr'    => 'Le {date}, {name} a écrit :',
                'es'    => 'El {date}, {name} escribió:',
                'it'    => 'Il {date}, {name} ha scritto:',
                'nl'    => 'Op {date} schreef {name}:',
                'pl'    => 'Dnia {date} {name} napisał(a):',
                default => 'On {date}, {name} wrote:',
            }, ['{date}' => (string) $date, '{name}' => $contact->name]);
        }
        $subject = 'Re: ' . mb_substr(ComposedText::of($topic), 0, 150);

        return new NotificationRequest(SendContactReply::OCCASION, $replyId, 'visitor', $contact->email, $contact->locale, $branding, ['subject' => $subject, 'message' => $message] + (null === $quote ? [] : ['originalMessage' => $quote ? $contact->message : '', 'attribution' => $attribution, 'quote' => $quote ? $attribution . "\n" . self::quoted($contact->message) : '']));
    }
}
