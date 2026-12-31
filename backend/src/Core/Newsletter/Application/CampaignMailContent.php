<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Mail\Application\BulkMailContent;
use App\Core\Shared\Application\NotificationRequest;

/**
 * Supplies the text of a newsletter mail to the builder (R-30-31). A campaign mail names its recipient record
 * (`c<campaign>r<recipient>`): the frozen campaign text of the subscriber's language, falling back to the default
 * language (R-30-30). A preview or a test mail carries the text it shows (`markdown` field); only test mail is marked "[Test]". The
 * rendering of a campaign language is kept for the next recipient of the same worker.
 */
final class CampaignMailContent implements BulkMailContent
{
    public const string TEST = '1';

    /** @var array<string, array{linked: list<string>, state: string, body: array{html: string, text: string, placeholders: CampaignNamePlaceholder}}> */
    private array $rendered = [];

    public function __construct(private readonly Campaigns $campaigns, private readonly CampaignRecipients $recipients, private readonly CampaignRenderer $renderer)
    {
    }

    public function resolve(NotificationRequest $request): array
    {
        $fields = $request->fields;
        $unsubscribe = $fields['unsubscribeUrl'] ?? '';
        $delivery = !isset($fields['markdown']);
        $name = $fields['name'] ?? null;

        if (!$delivery) {
            $subject = $fields['subject'] ?? '';
            $preheader = $fields['preheader'] ?? '';
            $body = $this->renderer->prepare($fields['markdown'], $request->locale);

            if (self::TEST === ($fields['test'] ?? '')) {
                $subject = '[Test] ' . $subject;
            }
        } else {
            $recipient = $this->recipients->byRef($request->recordId) ?? throw new \InvalidArgumentException('The campaign mail has no recipient record.');
            $campaign = $this->campaigns->byId($recipient->campaignId) ?? throw new \InvalidArgumentException('The campaign of the mail is gone.');
            $locale = isset($campaign->content()[$request->locale]) ? $request->locale : $request->branding->defaultLocale;
            $version = $campaign->content()[$locale] ?? throw new \InvalidArgumentException('The campaign has no text for the language.');
            $key = $campaign->id . '|' . $locale;
            // The rendering is kept, the media are not believed: one query per mail that links any, and a document
            // withdrawn or renamed meanwhile makes the text be rendered again. The state is read before the rendering.
            $media = $this->rendered[$key]['linked'] ?? $this->renderer->linkedMedia($version['body']);
            $state = $this->renderer->mediaState($media);

            if (($this->rendered[$key]['state'] ?? null) !== $state) {
                $this->rendered[$key] = ['linked' => $media, 'state' => $state, 'body' => $this->renderer->prepare($version['body'], $locale)];
            }
            $body = $this->rendered[$key]['body'];
            ['subject' => $subject, 'preheader' => $preheader] = $version;
        }

        $subject = CampaignNamePlaceholder::subject($subject, $name);

        return ['subject' => $subject, 'preheader' => $preheader] + $this->renderer->personalise($body, $unsubscribe, $fields['preferencesUrl'] ?? '', $name);
    }
}
