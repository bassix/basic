<?php

declare(strict_types=1);

namespace App\Core\Mail\Presentation\Api;

use ApiPlatform\OpenApi\Factory\OpenApiFactoryInterface;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use ApiPlatform\OpenApi\Model\PathItem;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use ApiPlatform\OpenApi\OpenApi;
use App\Core\Mail\Application\BusinessMailKinds;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;

/** The authenticated binary download is a controller route, outside API Platform's resource discovery. */
#[AsDecorator('api_platform.openapi.factory')]
final readonly class MailOutboxOpenApiFactory implements OpenApiFactoryInterface
{
    public function __construct(#[AutowireDecorated] private OpenApiFactoryInterface $decorated)
    {
    }

    public function __invoke(array $context = []): OpenApi
    {
        $api = ($this->decorated)($context);
        $schemas = $api->getComponents()->getSchemas() ?? throw new \LogicException('The API schema catalogue is missing.');
        $route = ['type' => 'string', 'enum' => ['account', 'environment-bootstrap', 'sink']];
        $report = ['type' => ['object', 'null'], 'properties' => ['kind' => ['type' => 'string', 'enum' => ['bounced', 'policy', 'delayed', 'other']], 'at' => ['type' => 'string', 'format' => 'date-time']], 'required' => ['kind', 'at']];
        $event = ['type' => 'object', 'required' => ['at', 'dimension', 'state'], 'properties' => ['at' => ['type' => 'string', 'format' => 'date-time'], 'dimension' => ['type' => 'string', 'enum' => ['sending', 'filing', 'delivery']], 'state' => ['type' => 'string'], 'reason' => ['type' => ['string', 'null']]]];
        $detail = $schemas['MailOutboxDetail'] ?? throw new \LogicException('The outbox detail schema is missing.');
        $detail['properties']['route'] = $route;
        $detail['properties']['deliveryReport'] = $report;
        $detail['properties']['recipientRole'] = ['type' => 'string', 'enum' => ['internal']];
        $detail['properties']['delivery'] = $detail['properties']['timeline'] = ['type' => 'array', 'items' => $event, 'description' => 'Every event in server order (at, then ID), including equal times and repeated states. Requires mail.outbox.manage.'];
        $detail['properties']['resendSource'] = ['type' => 'object', 'required' => ['subject', 'version'], 'properties' => ['subject' => ['type' => 'string'], 'version' => ['type' => 'integer', 'minimum' => 1], 'recipient' => ['type' => 'string'], 'recipientRole' => ['type' => 'string', 'enum' => ['internal']]], 'description' => 'Current rebuildable source; recipient OR internal recipientRole. Requires mail.outbox.manage.'];
        $schemas['MailOutboxDetail'] = $detail;
        $row = $detail['properties'];

        foreach (['timeline', 'delivery', 'resendSource', 'sourceVersion', 'snapshotSha256', 'uid', 'uidValidity', 'folder', 'resendOf'] as $key) {
            unset($row[$key]);
        }
        $row['recipientCount'] = ['type' => 'integer', 'minimum' => 0, 'description' => 'Campaign recipient count, instead of an address.'];
        $row['aggregate'] = ['type' => 'object', 'additionalProperties' => ['type' => 'integer']];
        $page = $schemas['MailOutboxPage'] ?? throw new \LogicException('The outbox page schema is missing.');
        $page['properties']['items'] = ['type' => 'array', 'items' => ['type' => 'object', 'properties' => $row]];
        $page['properties']['counts'] = ['type' => 'object', 'required' => ['all', 'problems', 'waiting', 'sent', 'copy'], 'properties' => array_fill_keys(['all', 'problems', 'waiting', 'sent', 'copy'], ['type' => 'integer', 'minimum' => 0])];
        $page['properties']['kinds'] = ['type' => 'array', 'items' => ['type' => 'string', 'enum' => BusinessMailKinds::filters()]];
        $page['properties']['kindGroups'] = ['type' => 'object', 'additionalProperties' => $page['properties']['kinds'], 'description' => 'Visible mail kinds by module id.'];
        $schemas['MailOutboxPage'] = $page;
        $list = $api->getPaths()->getPath('/api/admin/outbox');

        if ($list?->getGet() instanceof Operation) {
            $parameters = [
                new Parameter('view', 'query', 'Counts apply search, type, dates and permission scope, independently of view and pagination. sending=failed maps to problems.', schema: ['type' => 'string', 'enum' => ['all', 'problems', 'waiting', 'sent', 'copy'], 'default' => 'all']),
                new Parameter('kind', 'query', 'Canonical mail kinds; each needs a mail.kindLabel translation.', schema: ['type' => 'string', 'enum' => BusinessMailKinds::filters()]),
                new Parameter('q', 'query', 'Subject only without mail.outbox.manage; subject or external recipient with it. Internal recipients are always subject-only.', schema: ['type' => 'string', 'maxLength' => 120]),
                new Parameter('from', 'query', schema: ['type' => 'string', 'format' => 'date']),
                new Parameter('to', 'query', schema: ['type' => 'string', 'format' => 'date']),
                new Parameter('sending', 'query', schema: ['type' => 'string', 'enum' => ['queued', 'sending', 'accepted', 'unknown', 'failed', 'cancelled']]),
                new Parameter('filing', 'query', schema: ['type' => 'string', 'enum' => ['pending', 'storing', 'stored', 'skipped', 'failed', 'unknown']]),
                new Parameter('page', 'query', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 100000]),
                new Parameter('limit', 'query', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 100]),
            ];
            $api->getPaths()->addPath('/api/admin/outbox', $list->withGet($list->getGet()->withParameters($parameters)));
        }
        $recipients = $api->getPaths()->getPath('/api/admin/outbox/{id}/recipients');

        if ($recipients?->getGet() instanceof Operation) {
            $parameters = [
                new Parameter('id', 'path', required: true, schema: ['type' => 'string', 'format' => 'uuid']),
                new Parameter('page', 'query', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 100000, 'default' => 1]),
                new Parameter('limit', 'query', 'Maximum 50 for campaign ids; maximum 100 for standalone mail ids. Larger values return 422.', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 100, 'default' => 25]),
            ];
            $parameters[] = new Parameter('q', 'query', 'Campaign inspection only: searches full ordinary addresses, never internal or erased identities.', schema: ['type' => 'string', 'maxLength' => 120]);
            $parameters[] = new Parameter('sending', 'query', schema: ['type' => 'string', 'enum' => ['queued', 'sending', 'accepted', 'failed', 'unknown', 'cancelled']]);
            $parameters[] = new Parameter('report', 'query', schema: ['type' => 'string', 'enum' => ['all', 'any', 'none', 'bounced', 'policy', 'delayed'], 'default' => 'all']);
            $api->getPaths()->addPath('/api/admin/outbox/{id}/recipients', $recipients->withGet($recipients->getGet()->withParameters($parameters)->withDescription('Requires mail.outbox.read and mail.outbox.manage, never campaign-send. No-store. Standalone name/address disclosure is unchanged (limit up to 100). Campaign limit is at most 50; adds id/ref, intentId, identity, subscriberId, sending, canonical reason, attempts, acceptedAt, route, deliveryReport, aggregate, canSearch and retryAvailable. Full ordinary addresses and current nullable stored names remain visible without subscriber-read; names are disclosed only with a recipient address, never for internal/erased identities; q searches addresses only; subscriber links require subscriber-read and the module active. Internal/erased identities have no address/link and cannot match q. Retained campaign evidence remains accessible with Newsletter off; retryAvailable requires campaign-send, active Newsletter and eligible state. Invalid query is 422; 403 reveals no context.')));
        }
        $recipientPage = $schemas['MailOutboxRecipients'] ?? throw new \LogicException('The outbox recipient schema is missing.');
        $recipientPage['properties']['aggregate'] = ['type' => ['object', 'null'], 'additionalProperties' => ['type' => 'integer']];
        $recipientPage['properties']['items'] = ['type' => 'array', 'items' => ['type' => 'object', 'properties' => ['name' => ['type' => ['string', 'null']], 'address' => ['type' => 'string'], 'recipientRole' => ['type' => 'string', 'enum' => ['internal']]]]];
        $schemas['MailOutboxRecipients'] = $recipientPage;
        $resend = $api->getPaths()->getPath('/api/admin/outbox/{id}/resend');

        if ($resend?->getPost() instanceof Operation) {
            $responses = $resend->getPost()->getResponses() ?? [];
            $responses['409'] = new Response('version_conflict: reread current subject, recipient and version; source_gone: no rebuildable source. No intent is created.');
            $body = new RequestBody('The version of the current source shown to the operator.', new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'required' => ['version'], 'additionalProperties' => false, 'properties' => ['version' => ['type' => 'integer', 'minimum' => 1]]]]]), true);
            $api->getPaths()->addPath('/api/admin/outbox/{id}/resend', $resend->withPost($resend->getPost()->withResponses($responses)->withRequestBody($body)));
        }
        $api->getPaths()->addPath('/api/admin/outbox/{id}/eml', new PathItem(get: new Operation(
            operationId: 'mail_outbox_eml',
            tags: ['MailOutboxDetail'],
            responses: [
                '200' => new Response('Private immutable original; requires mail.outbox.manage.', content: new \ArrayObject(['message/rfc822' => ['schema' => ['type' => 'string', 'format' => 'binary']]])),
                '401' => new Response('Authentication required.'),
                '403' => new Response('The current profile cannot manage the outbox.'),
                '409' => new Response('No intact retained original is available.'),
            ],
            summary: 'Download the retained original MIME message.',
            parameters: [new Parameter('id', 'path', required: true, schema: ['type' => 'string', 'format' => 'uuid'])],
        )));

        $api->getPaths()->addPath('/api/admin/outbox/{id}/recipients/export.csv', new PathItem(get: new Operation(
            operationId: 'outbox_campaign_recipient_export',
            tags: ['MailOutboxDetail'],
            responses: ['200' => new Response('A private bounded CSV attachment.', content: new \ArrayObject(['text/csv' => ['schema' => ['type' => 'string', 'format' => 'binary']]])),
                '401'         => new Response('Authentication required.'), '403' => new Response('Forbidden without context.'), '404' => new Response('No campaign history.'), '422' => new Response('Invalid bounded recipient query.')],
            summary: 'Exports the displayed campaign recipient page.',
            description: 'One displayed page with applied search/filters, at most 50 rows; selects before excluding internal/erased rows, without backfilling. Header-only if no eligible row. UTF-8, CRLF, formula-safe cells; Primary Email, Display Name (stored name, otherwise empty), Sending, Reason, Accepted at, Delivery report, Report at, Campaign. Canonical English sending/reason/report identifiers, absent report none, UTC ISO 8601 times or empty. Requires newsletter.export and newsletter.subscribers.read plus mail.outbox.read and mail.outbox.manage; no campaign-send requirement; retained history policy. No-store attachment; one safe actor/campaign/door/filter/actual-row-count journal event. No mail or subscriber mutation.',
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
