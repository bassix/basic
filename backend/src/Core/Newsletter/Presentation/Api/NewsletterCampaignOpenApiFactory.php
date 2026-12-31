<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Presentation\Api;

use ApiPlatform\OpenApi\Factory\OpenApiFactoryInterface;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use ApiPlatform\OpenApi\Model\PathItem;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use ApiPlatform\OpenApi\OpenApi;
use App\Core\Newsletter\Application\TestCampaign;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;

/** The routes of `NewsletterCampaignController` are controller routes, outside API Platform's resource discovery; this documents them. */
#[AsDecorator('api_platform.openapi.factory')]
final readonly class NewsletterCampaignOpenApiFactory implements OpenApiFactoryInterface
{
    private const string FORBIDDEN = 'The profile lacks the action (403 without data).';

    public function __construct(#[AutowireDecorated] private OpenApiFactoryInterface $decorated)
    {
    }

    public function __invoke(array $context = []): OpenApi
    {
        $api = ($this->decorated)($context);
        $id = new Parameter('id', 'path', required: true, schema: ['type' => 'string', 'format' => 'uuid']);
        $forbidden = new Response(self::FORBIDDEN);
        $json = static fn (string $description): Response => new Response($description, content: new \ArrayObject(['application/json' => ['schema' => ['type' => 'object']]]));
        $body = static fn (array $properties): RequestBody => new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'properties' => $properties]]]), required: true);
        $content = ['type' => 'object', 'description' => 'Per language: subject, preheader and Markdown body (mail profile: no raw HTML, links https or site paths, images only as ![alt](media:<released image id>), a document of the library as [label](media:<released document id>); an image or a document that is not public answers 422 with image_not_public or document_not_public for content.<language>.body; a link may name a place behind the id ([label](media:<id>#page=2)), and a media: link or image the server cannot read answers 422 media_link_invalid). Unknown double-brace text in subject/body stays literal, never evaluated. Body links {{unsubscribeUrl}} and {{preferencesUrl}} keep their behavior. Salutations use {{name}} or {{name|dear reader}}; missing names without fallback remove preceding horizontal whitespace. Names and fallbacks are literal escaped text. Delivery uses the stored name; preview and test use a synthetic nameVariant. The preheader allows no placeholders.'];
        $nameVariant = ['type' => 'string', 'enum' => ['sample', 'none'], 'default' => 'sample', 'example' => 'none', 'description' => 'Synthetic salutation: sample uses Ada Lovelace; none uses no name. Never accepts a subscriber id or a real name, never looks up subscriber names, and is not campaign content.'];
        $syntheticBody = static fn (array $properties, array $required): RequestBody => new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'additionalProperties' => false, 'required' => $required, 'properties' => $properties + ['nameVariant' => $nameVariant]]]]), required: true);
        $target = ['type' => 'object', 'description' => 'Who the campaign goes to: `lists` (ids; any of them) and `segmentId` (its criteria are copied). Administrators only (403 for others); absent leaves it unchanged, empty means every confirmed subscriber of the campaign languages.', 'properties' => ['lists' => ['type' => 'array', 'items' => ['type' => 'string', 'format' => 'uuid']], 'segmentId' => ['type' => 'string']]];
        $operation = static fn (string $name, string $summary, string $description, array $parameters = [], ?RequestBody $request = null, string $status = '200'): Operation => new Operation(
            operationId: 'newsletter_campaign_' . $name,
            tags: ['Newsletter'],
            responses: [$status => $json($description), '403' => $forbidden, '409' => new Response('The campaign is not in a state that allows it (a violation names the reason).'), '422' => new Response('A value is invalid (subject or preheader with controls or a line break, preheader with placeholders, invalid encoding, too long, invalid request fields or synthetic nameVariant).')],
            summary: $summary,
            parameters: $parameters,
            requestBody: $request,
        );
        $paths = $api->getPaths();
        $paths->addPath('/api/admin/newsletter/campaigns', new PathItem(
            get: $operation('list', 'Lists campaigns, newest first.', 'A page; staff without newsletter.campaigns.send see no counters (newsletter.campaigns.read).', [new Parameter('page', 'query', schema: ['type' => 'integer']), new Parameter('limit', 'query', schema: ['type' => 'integer'])]),
            post: $operation('create', 'Creates a draft.', 'The draft (newsletter.campaigns.write).', [], $body(['name' => ['type' => 'string'], 'content' => $content, 'target' => $target]), '201'),
        ));
        $paths->addPath('/api/admin/newsletter/campaigns/preview', new PathItem(post: $operation('preview', 'Renders unsaved text with the selected synthetic salutation (sandbox the html in an iframe).', 'Rendered subject without [Test], preheader, html and text; nothing is stored or sent (newsletter.campaigns.write). Invalid nameVariant types/values or extra fields return 422 invalid_request.', [], $syntheticBody(['locale' => ['type' => 'string'], 'subject' => ['type' => 'string', 'example' => 'Hello {{name|dear reader}},'], 'preheader' => ['type' => 'string'], 'body' => ['type' => 'string', 'example' => 'Hello {{name}}, [Unsubscribe]({{unsubscribeUrl}})']], ['locale']))));
        $paths->addPath('/api/admin/newsletter/campaigns/test-recipients', new PathItem(get: $operation('test_recipients', 'The internal addresses a test mail may go to.', 'The operator addresses (newsletter.campaigns.write).')));
        $paths->addPath('/api/admin/newsletter/campaigns/{id}', new PathItem(
            get: $operation('detail', 'Shows a campaign with its text and counters.', 'The campaign (newsletter.campaigns.read); counters include erased deliveries in selected and an optional nonzero `erased` count, without retaining their identities. `testMail` is what became of the mails of the last test send: `state` (queued, sending, accepted, unknown, failed, cancelled) and the `reason` code of a failed or unknown one, null without a test.', [$id]),
            put: $operation('update', 'Replaces the text; a scheduled campaign returns to draft.', 'The campaign (newsletter.campaigns.write); 409 `version_conflict` when `version` is stale.', [$id], $body(['version' => ['type' => 'integer'], 'name' => ['type' => 'string'], 'content' => $content, 'target' => $target])),
        ));
        $paths->addPath('/api/admin/newsletter/campaigns/{id}/duplicate', new PathItem(post: $operation('duplicate', 'Copies a campaign as a new draft.', 'The copy (newsletter.campaigns.write).', [$id], null, '201')));
        $paths->addPath('/api/admin/newsletter/campaigns/{id}/test', new PathItem(post: $operation('test', 'Sends saved text as a "[Test]" mail with the selected synthetic salutation to internal addresses only.', 'The number queued; at most 5 addresses, 20 mails per account and hour (newsletter.campaigns.write). Uses harmless test unsubscribe/preference links. Invalid nameVariant types/values or extra fields return 422 invalid_request before queuing.', [$id], $syntheticBody(['locale' => ['type' => 'string'], 'recipients' => ['type' => 'array', 'maxItems' => TestCampaign::MAX_RECIPIENTS, 'items' => ['type' => 'string']]], ['locale', 'recipients']))));
        $paths->addPath('/api/admin/newsletter/campaigns/{id}/audience', new PathItem(get: $operation('audience', 'The recipients a campaign would reach now.', 'Count per language, fallback count, rate and estimated minutes (newsletter.campaigns.send).', [$id])));
        $paths->addPath('/api/admin/newsletter/campaigns/{id}/schedule', new PathItem(post: $operation('schedule', 'Schedules the campaign after the administrator confirmed the count.', 'The scheduled campaign (newsletter.campaigns.send); 409 `count_changed` names the actual count, `test_required` asks for a test send first.', [$id], $body(['scheduledAt' => ['type' => 'string', 'format' => 'date-time'], 'expectedRecipients' => ['type' => 'integer']]))));
        $recipientParameters = [$id,
            new Parameter('page', 'query', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 100000, 'default' => 1]),
            new Parameter('limit', 'query', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 50, 'default' => 25]),
            new Parameter('q', 'query', 'Searches the full shown address; rejected without newsletter.subscribers.read. Internal and erased identities never match.', schema: ['type' => 'string', 'maxLength' => 120]),
            new Parameter('sending', 'query', schema: ['type' => 'string', 'enum' => ['queued', 'sending', 'accepted', 'failed', 'unknown', 'cancelled']]),
            new Parameter('report', 'query', schema: ['type' => 'string', 'enum' => ['all', 'any', 'none', 'bounced', 'policy', 'delayed'], 'default' => 'all']),
        ];
        $recipientDescription = 'Requires newsletter.campaigns.send independently of Outbox rights; active Newsletter only. No-store items/total/page/pages, unchanged aggregate counters, canSearch and retryAvailable. Rows: id/ref, intentId, identity, subscriberId, optional full address and nullable stored name, sending, canonical reason, attempts, acceptedAt, route and deliveryReport {kind,at} or null. Without newsletter.subscribers.read no name, address, subscriber link or search. Names reflect current subscriber data, never a snapshot; q searches addresses only. Internal/erased rows have no name or address and cannot match q. Retry requires send, an active module and eligible campaign state. Invalid query is 422; 403 reveals no context.';
        $recipientOperation = $operation('recipients', 'Inspects counted campaign recipients.', $recipientDescription, $recipientParameters);
        $recipientResponses = $recipientOperation->getResponses();
        $recipientResponses['200'] = new Response($recipientDescription, content: new \ArrayObject([
            'application/json' => ['schema' => ['type' => 'object', 'properties' => [
                'aggregate' => ['type' => 'object', 'additionalProperties' => ['type' => 'integer']],
                'items'     => ['type' => 'array', 'items' => ['type' => 'object', 'properties' => [
                    'name' => ['type' => ['string', 'null'], 'description' => 'Current stored subscriber name, disclosed only with a visible recipient address.'],
                ]]],
            ]]],
        ]));
        $paths->addPath('/api/admin/newsletter/campaigns/{id}/recipients', new PathItem(get: $recipientOperation->withResponses($recipientResponses)));
        $paths->addPath('/api/admin/newsletter/campaigns/{id}/retry', new PathItem(post: $operation('retry', 'Restarts failed mails, idempotent.', 'How many were restarted and how many skipped (no longer confirmed, suppressed, or no room in the newsletter quota right now); the campaign follows (newsletter.campaigns.send).', [$id])));

        foreach (['pause' => 'Pauses a sending campaign; queued mail waits and goes out unchanged on resume.', 'resume' => 'Resumes a paused campaign without duplicates; refused while the account is paused, missing or the bounce safety stop holds.', 'cancel' => 'Cancels a scheduled, sending or paused campaign; queued mail is never sent.'] as $action => $summary) {
            $paths->addPath('/api/admin/newsletter/campaigns/{id}/' . $action, new PathItem(post: $operation($action, $summary, 'The campaign (newsletter.campaigns.send).', [$id])));
        }

        $api->getPaths()->addPath('/api/admin/newsletter/campaigns/{id}/recipients/export.csv', new PathItem(get: new Operation(
            operationId: 'campaign_campaign_recipient_export',
            tags: ['Newsletter'],
            responses: ['200' => new Response('A private bounded CSV attachment.', content: new \ArrayObject(['text/csv' => ['schema' => ['type' => 'string', 'format' => 'binary']]])),
                '401'         => new Response('Authentication required.'), '403' => new Response('Forbidden without context.'), '404' => new Response('No campaign history.'), '422' => new Response('Invalid bounded recipient query.')],
            summary: 'Exports the displayed campaign recipient page.',
            description: 'One displayed page with applied search/filters, at most 50 rows; selects before excluding internal/erased rows, without backfilling. Header-only if no eligible row. UTF-8, CRLF, formula-safe cells; Primary Email, Display Name (stored name, otherwise empty), Sending, Reason, Accepted at, Delivery report, Report at, Campaign. Canonical English sending/reason/report identifiers, absent report none, UTC ISO 8601 times or empty. Requires newsletter.export and newsletter.subscribers.read plus newsletter.campaigns.send; active Newsletter only. No-store attachment; one safe actor/campaign/door/filter/actual-row-count journal event. No mail or subscriber mutation.',
            parameters: [
                new Parameter('id', 'path', required: true, schema: ['type' => 'string', 'format' => 'uuid']),
                new Parameter('page', 'query', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 100000, 'default' => 1]),
                new Parameter('limit', 'query', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 50, 'default' => 25]),
                new Parameter('q', 'query', schema: ['type' => 'string', 'maxLength' => 120]),
                new Parameter('sending', 'query', schema: ['type' => 'string', 'enum' => ['queued', 'sending', 'accepted', 'failed', 'unknown', 'cancelled']]),
                new Parameter('report', 'query', schema: ['type' => 'string', 'enum' => ['all', 'any', 'none', 'bounced', 'policy', 'delayed']]),
            ],
        )));

        return $api;
    }
}
