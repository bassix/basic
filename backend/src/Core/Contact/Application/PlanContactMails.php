<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Contact\Domain\ContactRequest;
use App\Core\Mail\Application\MailDispatcher;
use App\Core\Mail\Application\MailHistory;
use App\Core\Shared\Application\AntiSpam\BudgetCheck;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Application\OperatorDelivery;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Site\Application\MailRoutingReader;
use App\Core\Site\Application\OperatorMailFooter;
use App\Core\Site\Application\OperatorMailRouting;
use App\Core\Site\Application\SiteBrandReader;
use Psr\Log\LoggerInterface;
use Symfony\Component\Messenger\Attribute\AsMessageHandler;

/**
 * Plans the mails of a stored request (R-31-03, R-95-19), synchronously inside the transaction that stores it, so the
 * request and its MailIntents commit or roll back together (R-95-51). Recipients, sender roles and the branding are
 * resolved now and travel as a snapshot; later changes to the settings or the routing do not reach the queued mails.
 * The operator notification goes to every `contactRecipients` address with the visitor only as `Reply-To`; the visitor
 * gets the neutral confirmation only when `contact.confirmation` is on and no confirmation went to the same address in
 * the last 24 hours. If the queue budget cannot hold all new intents, nothing is planned and the request is refused with
 * 429 (R-95-18). The intent IDs are stable per request, role and address, so a redelivered event adds nothing.
 */
#[AsMessageHandler(bus: 'event.bus')]
final readonly class PlanContactMails
{
    public const string OPERATOR = 'contact-operator';

    public const string CONFIRMATION = 'contact-confirmation';

    public const int CONFIRMATION_COOLDOWN = 86400;

    public function __construct(
        private ContactRequests $requests,
        private SiteBrandReader $brand,
        private ContactRulesReader $rules,
        private MailRoutingReader $routing,
        private MailDispatcher $mails,
        private MailHistory $history,
        private QueueBacklog $queue,
        private Clock $clock,
        private LoggerInterface $logger,
        private OperatorMailFooter $footer,
        private ContactExtraFields $extra,
        private ContactAttachments $attachments,
        private OperatorDelivery $delivery = new OperatorDelivery(),
    ) {
    }

    /** @throws Rejected (429) when the queue budget cannot hold every mail of the request: the caller's transaction rolls the request back */
    public function __invoke(ContactRequestReceived $event): void
    {
        $request = $this->requests->get($event->requestId);

        if (!$request instanceof ContactRequest || !$request->isNew()) {
            return;
        }
        $brand = ($this->brand)() ?? throw new \LogicException('The site settings row is missing; run the seed.');
        $branding = new BrandingSnapshot($brand->siteName, $brand->defaultLocale, $brand->locales, $brand->themePrimary, $brand->themeSecondary, $brand->themeTertiary, operatorFooter: ($this->footer)($brand->locales));
        $rules = ($this->rules)() ?? throw new \LogicException('The site settings row is missing; run the seed.');
        $mails = $rules->notifyOperator ? $this->operatorMails($request, $branding) : [];

        if ($rules->confirmation && !$this->history->queuedAfter(self::CONFIRMATION, $request->email, $this->clock->now()->modify(\sprintf('-%d seconds', self::CONFIRMATION_COOLDOWN)))) {
            // Fixed neutral text (R-95-19): no field of the request reaches the confirmation.
            $mails[] = new NotificationRequest(self::CONFIRMATION, $request->id, 'visitor', $request->email, $request->locale, $branding);
        }

        // Only new intents take capacity (R-95-18); the dispatcher owns deduplication, also on a full queue.
        // Admission and this check run under the submission lock.
        $newMails = array_filter($mails, $this->mails->isNew(...));

        if ([] !== $newMails && $this->queue->queued() + \count($newMails) > $rules->queueMax) {
            throw new Rejected(Rejection::RateLimited, BudgetCheck::RETRY_AFTER);
        }

        foreach ($mails as $mail) {
            $this->mails->dispatch($mail);
        }
    }

    /** @return list<NotificationRequest> */
    private function operatorMails(ContactRequest $request, BrandingSnapshot $branding): array
    {
        $routing = ($this->routing)();
        $recipients = $routing instanceof OperatorMailRouting ? $routing->contactRecipients : [];
        $fields = ['name' => $request->name, 'email' => $request->email, 'subject' => $request->subject ?? '', 'message' => $request->message] + $this->extra->mailFields($request) + $this->attachmentFields($request);
        $mails = [];

        foreach ($recipients as $address) {
            if (!MailConfiguration::isAddress($address)) {
                // A broken routing entry must not cost the visitor's request; the log names the request, never the address (R-95-70).
                $this->logger->warning('Contact recipient skipped: not a single e-mail address.', ['requestId' => $request->id]);

                continue;
            }
            $mails[] = new NotificationRequest(self::OPERATOR, $request->id, 'operator', $address, $request->locale, $branding, $fields, $request->email);
        }

        if ([] === $recipients) {
            $this->logger->warning('Contact request stored without an operator notification: no contact recipients are configured.', ['requestId' => $request->id]);
        }

        return [] === $mails ? $this->delivery->missing(self::OPERATOR, $request->id, 'operator', $branding) : $mails;
    }

    /**
     * The attachments by name, type and size, never as mail attachments (#1027): `attachments` is the count, `attachment:<n>`
     * one line each. Plaintext only; the template escapes, and no name reaches a header (R-95-50).
     *
     * @return array<string, string>
     */
    private function attachmentFields(ContactRequest $request): array
    {
        $files = $this->attachments->forContact($request->id);

        if ([] === $files) {
            return [];
        }
        $fields = ['attachments' => (string) \count($files)];

        foreach ($files as $index => $file) {
            $fields['attachment:' . ($index + 1)] = $file->line();
        }

        return $fields;
    }
}
