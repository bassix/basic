<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\Resend;

use App\Core\Contact\Application\ContactReplies;
use App\Core\Contact\Application\ContactReplyMail;
use App\Core\Contact\Application\ContactRequests;
use App\Core\Contact\Application\ContactRulesReader;
use App\Core\Contact\Application\PlanContactMails;
use App\Core\Contact\Application\SendContactReply;
use App\Core\Contact\Domain\ContactReply;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Mail\Application\MailResendReference;
use App\Core\Mail\Application\MailResendSource;
use App\Core\Mail\Application\MailSourceVersionConflict;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Site\Application\MailRoutingReader;
use App\Core\Site\Application\OperatorMailFooter;
use App\Core\Site\Application\OperatorMailRouting;
use App\Core\Site\Application\SiteBrandReader;

/** Rebuilds an accepted contact mail from its current source and current site policy. */
final readonly class ContactMailResendSource implements MailResendSource
{
    public function __construct(
        private ContactRequests $requests,
        private ContactReplies $replies,
        private ContactReplyMail $replyMail,
        private SiteBrandReader $brand,
        private ContactRulesReader $rules,
        private MailRoutingReader $routing,
        private OperatorMailFooter $footer,
    ) {
    }

    public function sourceVersion(MailResendReference $original): ?int
    {
        $request = $this->currentRequest($original);

        return $request instanceof NotificationRequest ? $this->version($request) : null;
    }

    public function requestFor(MailResendReference $original, int $expectedSourceVersion): ?NotificationRequest
    {
        $request = $this->currentRequest($original);

        if ($request instanceof NotificationRequest && $this->version($request) !== $expectedSourceVersion) {
            throw new MailSourceVersionConflict('source_changed');
        }

        return $request;
    }

    private function version(NotificationRequest $request): int
    {
        return (int) hexdec(substr(hash('sha256', json_encode($request->toArray(), JSON_THROW_ON_ERROR)), 0, 12));
    }

    private function currentRequest(MailResendReference $original): ?NotificationRequest
    {
        $source = $this->source($original);

        if (null === $source) {
            return null;
        }

        if ($source instanceof ContactReply) {
            $contact = $this->requests->get($source->contactId);

            if (!$contact instanceof ContactRequest || !$contact->status()->isInbox() || !($this->brand)() instanceof \App\Core\Site\Application\SiteBrand) {
                return null;
            }
            $request = $this->replyMail->request($contact, $source->id, $source->message);

            return $request->role === $original->role ? $request : null;
        }

        $rules = ($this->rules)();

        if (!$rules instanceof \App\Core\Contact\Application\ContactRules) {
            return null;
        }
        $brand = ($this->brand)();

        if (!$brand instanceof \App\Core\Site\Application\SiteBrand) {
            return null;
        }
        $branding = new BrandingSnapshot($brand->siteName, $brand->defaultLocale, $brand->locales, $brand->themePrimary, $brand->themeSecondary, $brand->themeTertiary, operatorFooter: ($this->footer)($brand->locales));

        if (PlanContactMails::CONFIRMATION === $original->occasion) {
            return $rules->confirmation && 'visitor' === $original->role
                ? new NotificationRequest(PlanContactMails::CONFIRMATION, $source->id, 'visitor', $source->email, $source->locale, $branding)
                : null;
        }

        $routing = ($this->routing)();
        $recipients = $routing instanceof OperatorMailRouting ? $routing->contactRecipients : [];

        if (!$rules->notifyOperator || 'operator' !== $original->role || [] === $recipients) {
            return null;
        }

        return new NotificationRequest(
            PlanContactMails::OPERATOR,
            $source->id,
            'operator',
            \in_array($original->address, $recipients, true) ? $original->address : $recipients[0],
            $source->locale,
            $branding,
            ['name' => $source->name, 'email' => $source->email, 'subject' => $source->subject ?? '', 'message' => $source->message],
            $source->email,
        );
    }

    private function source(MailResendReference $original): ContactRequest|ContactReply|null
    {
        if (SendContactReply::OCCASION === $original->occasion) {
            $reply = $this->replies->get($original->recordId);

            if (!$reply instanceof ContactReply || 'visitor' !== $original->role) {
                return null;
            }
            $contact = $this->requests->get($reply->contactId);

            return $contact instanceof ContactRequest && $contact->status()->isInbox() && false === $this->requests->deletionOutcome($reply->contactId) ? $reply : null;
        }

        if (!\in_array($original->occasion, [PlanContactMails::OPERATOR, PlanContactMails::CONFIRMATION], true)) {
            return null;
        }
        $contact = $this->requests->get($original->recordId);

        // The ORM can already hold the source from a previous read; verify live existence under resend admission.
        return $contact instanceof ContactRequest && $contact->status()->isInbox() && false === $this->requests->deletionOutcome($original->recordId) ? $contact : null;
    }
}
