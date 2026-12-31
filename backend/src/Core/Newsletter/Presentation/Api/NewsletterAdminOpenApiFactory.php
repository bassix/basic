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
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;

/** The routes of `NewsletterAdminController` are controller routes, outside API Platform's resource discovery; this documents them. */
#[AsDecorator('api_platform.openapi.factory')]
final readonly class NewsletterAdminOpenApiFactory implements OpenApiFactoryInterface
{
    private const string FORBIDDEN = 'The profile lacks the action (403 without data).';

    public function __construct(#[AutowireDecorated] private OpenApiFactoryInterface $decorated)
    {
    }

    public function __invoke(array $context = []): OpenApi
    {
        $api = ($this->decorated)($context);
        $id = new Parameter('id', 'path', required: true, schema: ['type' => 'string', 'format' => 'uuid']);
        $filter = array_map(static fn (string $name): Parameter => new Parameter($name, 'query', schema: ['type' => 'string']), ['status', 'locale', 'source', 'from', 'to', 'search', 'list', 'customer', 'member']);
        $json = static fn (string $description): Response => new Response($description, content: new \ArrayObject(['application/json' => ['schema' => ['type' => 'object']]]));
        $subscriber = ['type' => 'object', 'required' => ['name'], 'properties' => [
            'name'              => ['type' => 'string', 'nullable' => true, 'maxLength' => 120, 'readOnly' => true, 'description' => 'Optional untrusted plain text; null for an unnamed subscriber. No name search or sorting.'],
            'status'            => ['type' => 'string', 'enum' => ['pending', 'confirmed', 'unsubscribed', 'bounced', 'blocked', 'trash']],
            'restorationStatus' => ['type' => 'string', 'nullable' => true, 'readOnly' => true, 'description' => 'Detail only: the status restored from trash, without sending mail.'],
        ]];
        $examples = [
            'named'   => ['value' => ['subscriber' => ['email' => 'alex@example.invalid', 'name' => 'Alex Example']]],
            'unnamed' => ['value' => ['subscriber' => ['email' => 'unnamed@example.invalid', 'name' => null]]],
        ];
        $detail = static fn (string $description): Response => new Response($description, content: new \ArrayObject(['application/json' => [
            'schema' => ['type' => 'object', 'properties' => ['subscriber' => $subscriber]], 'examples' => $examples,
        ]]));
        $api->getPaths()->addPath('/api/admin/newsletter/signup-protection', new PathItem(get: new Operation(
            operationId: 'newsletter_admin_signup_protection',
            tags: ['Newsletter'],
            responses: ['200' => $json('Sign-up protection: resetsAt (UTC ISO-8601 or null), mails {used, limit}, refused, waiting {rows, limit} (imports), publicWaiting {rows, limit} (form backlog and row cap). Numbers and one time only; requires newsletter.subscribers.read; no-store.'), '403' => new Response(self::FORBIDDEN), '503' => new Response('The limiter store is unavailable.')],
            summary: 'Reads the current sign-up budget without reserving it.',
        )));
        $api->getPaths()->addPath('/api/admin/newsletter/subscribers', new PathItem(get: new Operation(
            operationId: 'newsletter_admin_list',
            tags: ['Newsletter'],
            responses: ['200' => new Response('A page of subscribers with nullable name per item. `counts` holds the number of subscribers per status, including trash, that match the other filters; `totals` holds all of them. Normal views exclude trash; status=trash selects only trash. Requires newsletter.subscribers.read; no-store.', content: new \ArrayObject(['application/json' => [
                'schema' => ['type' => 'object', 'properties' => ['items' => ['type' => 'array', 'items' => $subscriber]]],
            ]])), '403' => new Response(self::FORBIDDEN), '422' => new Response('A query value is invalid; it is not echoed.')],
            summary: 'Lists newsletter subscribers.',
            parameters: [...$filter, new Parameter('page', 'query', schema: ['type' => 'integer']), new Parameter('limit', 'query', schema: ['type' => 'integer'])],
        ), post: new Operation(
            operationId: 'newsletter_admin_add',
            tags: ['Newsletter'],
            responses: ['201' => $json('The new subscriber, `pending`; the confirmation mail goes through the newsletter quota (`mailed` false means it waits); requires newsletter.subscribers.write.'), '403' => new Response(self::FORBIDDEN), '409' => new Response('The address is known, erased or suppressed (a violation names which).'), '422' => new Response('An invalid address, language or list.')],
            summary: 'Adds one subscriber by hand.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'required' => ['email'], 'properties' => ['email' => ['type' => 'string'], 'locale' => ['type' => 'string'], 'lists' => ['type' => 'array', 'items' => ['type' => 'string', 'format' => 'uuid']]]]]]), required: true),
        )));
        $api->getPaths()->addPath('/api/admin/newsletter/subscribers/{id}', new PathItem(
            get: new Operation(operationId: 'newsletter_admin_detail', tags: ['Newsletter'], responses: ['200' => $detail('The subscriber, including nullable name, with the consent timeline; requires newsletter.subscribers.read; no-store.'), '403' => new Response(self::FORBIDDEN), '404' => new Response('Unknown subscriber.')], summary: 'Shows one subscriber with the consent timeline.', parameters: [$id]),
            delete: new Operation(operationId: 'newsletter_admin_erase', tags: ['Newsletter'], responses: ['204' => new Response('Permanently erased from trash through the existing suppression and replay path; requires newsletter.erase. In a session restored by “Stay signed in” the server asks for the password once more.'), '403' => new Response(self::FORBIDDEN), '404' => new Response('Unknown subscriber.'), '409' => new Response('The subscriber is not in trash.')], summary: 'Permanently erases a subscriber from trash (GDPR Art. 17).', parameters: [$id]),
        ));

        foreach (['trash' => 'Moves a subscriber to trash and revokes the confirmation link; preserves prior status, memberships and consent records. Idempotent.', 'restore' => 'Restores the prior subscriber status without sending mail or issuing a confirmation link.'] as $action => $description) {
            $api->getPaths()->addPath('/api/admin/newsletter/subscribers/{id}/' . $action, new PathItem(post: new Operation(
                operationId: 'newsletter_admin_' . $action,
                tags: ['Newsletter'],
                responses: ['204' => new Response($description . ' Requires newsletter.subscribers.write; no-store.'), '403' => new Response(self::FORBIDDEN), '404' => new Response('Unknown subscriber.')] + ('restore' === $action ? ['409' => new Response('The subscriber is not in trash.')] : []),
                summary: $description,
                parameters: [$id],
            )));
        }
        $api->getPaths()->addPath('/api/admin/newsletter/subscribers/bulk-lists', new PathItem(post: new Operation(
            operationId: 'newsletter_admin_bulk_lists',
            tags: ['Newsletter'],
            responses: ['200' => $json('Counts: changed, skipped, unchanged, failed. Bounded rows (max 500) contain nullable id, outcome (changed/unchanged/skipped/failed), reason (changed/unchanged/ineligible/unavailable/failed/unattempted). Unavailable identities are null; no addresses, hashes or exception text. Earlier row commits survive later failures; remaining rows are skipped as unattempted after a row error. Idempotent; audited with actor and time. Requires newsletter.subscribers.write; no-store.'), '403' => new Response(self::FORBIDDEN), '413' => new Response('Body exceeds 32 KiB.'), '422' => new Response('Missing assignment consent confirmation, invalid selection or list, or more than 500 selected. Over-cap selections make no changes.')],
            summary: 'Adds selected subscribers to a list or removes them from it.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => [
                'type'       => 'object', 'additionalProperties' => false, 'required' => ['action', 'list'],
                'oneOf'      => [['required' => ['ids']], ['required' => ['allMatching']]],
                'properties' => [
                    'action'           => ['type' => 'string', 'enum' => ['add', 'remove']],
                    'list'             => ['type' => 'string', 'format' => 'uuid'],
                    'ids'              => ['type' => 'array', 'minItems' => 1, 'maxItems' => 500, 'items' => ['type' => 'string', 'format' => 'uuid']],
                    'allMatching'      => ['type' => 'boolean', 'enum' => [true]],
                    'filter'           => ['type' => 'object', 'description' => 'With allMatching only: the same status, locale, source, from, to, search and list filters as the subscriber list; omit empty values. The server snapshots up to 500 matching IDs before changing memberships.'],
                    'consentConfirmed' => ['type' => 'boolean', 'description' => 'Must be true for add: the operator explicitly confirms that consent for this list exists. Never records double opt-in.'],
                ],
            ]]]), required: true),
        )));
        $api->getPaths()->addPath('/api/admin/newsletter/subscribers/{id}/export', new PathItem(get: new Operation(
            operationId: 'newsletter_admin_access_export',
            tags: ['Newsletter'],
            responses: ['200' => $detail('The data of the person as a JSON attachment, including the literal nullable subscriber.name; requires newsletter.export; no-store.'), '403' => new Response(self::FORBIDDEN), '404' => new Response('Unknown subscriber.')],
            summary: 'Access export of one subscriber (GDPR Art. 15).',
            parameters: [$id],
        )));
        $api->getPaths()->addPath('/api/admin/newsletter/export.csv', new PathItem(get: new Operation(
            operationId: 'newsletter_admin_csv',
            tags: ['Newsletter'],
            responses: ['200' => new Response('The CSV attachment of the filter; name is appended after lists, empty for null. Existing columns retain their order. Every cell starting with =, +, -, @, TAB or CR, also after Unicode spacing, format or mark characters and LF, gets a leading apostrophe; requires newsletter.export; no-store.', content: new \ArrayObject(['text/csv' => ['schema' => ['type' => 'string']]])), '403' => new Response(self::FORBIDDEN), '422' => new Response('A query value is invalid.')],
            summary: 'Exports subscribers as CSV.',
            parameters: $filter,
        )));
        $api->getPaths()->addPath('/api/admin/newsletter/imports', new PathItem(post: new Operation(
            operationId: 'newsletter_admin_import',
            tags: ['Newsletter'],
            responses: ['200' => $json('The import report: counts and every skipped row with its line number and fixed reason code (invalid_name for an invalid name), never cell values. Requires newsletter.import (mode confirmed: newsletter.import.confirmed).'), '403' => new Response(self::FORBIDDEN), '422' => new Response('No usable CSV, or a confirmed import without attestation.')],
            summary: 'Imports subscribers from CSV text.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'required' => ['csv'], 'properties' => ['csv' => ['type' => 'string', 'description' => 'Required email column; optional name, locale, list, consented_at, source and evidence. In both modes an omitted or empty name becomes null for a new subscriber. Names use the shared trimmed, NFC, 120-code-point rule; controls are rejected before cleaning, never truncated. Invalid names skip the row without subscriber, consent or mail side effects. Known addresses are skipped and their names never overwritten. Export-added apostrophes remain literal on reimport and count towards the name limit. Confirmed mode still requires attestation and per-row consented_at and source.', 'example' => "email,name,locale\nalex@example.invalid,Alex Example,en\nunnamed@example.invalid,,en\n"], 'mode' => ['type' => 'string', 'enum' => ['pending', 'confirmed']], 'attestation' => ['type' => 'string']]]]]), required: true),
        )));
        $api->getPaths()->addPath('/api/admin/newsletter/subscribers/{id}/lists', new PathItem(put: new Operation(
            operationId: 'newsletter_admin_lists',
            tags: ['Newsletter'],
            responses: ['200' => $detail('The subscriber with the new memberships; requires newsletter.subscribers.write; no-store.'), '403' => new Response(self::FORBIDDEN), '404' => new Response('Unknown subscriber.'), '422' => new Response('An unknown list.')],
            summary: 'Sets the lists of one subscriber.',
            parameters: [$id],
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'required' => ['lists'], 'properties' => ['lists' => ['type' => 'array', 'items' => ['type' => 'string', 'format' => 'uuid']]]]]]), required: true),
        )));
        $api->getPaths()->addPath('/api/admin/newsletter/subscribers/{id}/block', new PathItem(post: new Operation(
            operationId: 'newsletter_admin_block',
            tags: ['Newsletter'],
            responses: ['200' => $detail('The subscriber is `blocked` (idempotent); requires newsletter.subscribers.write; no-store.'), '403' => new Response(self::FORBIDDEN), '404' => new Response('Unknown subscriber.'), '422' => new Response('The reason is missing or too long.')],
            summary: 'Blocks a subscriber by hand; the reason is kept in the consent timeline.',
            parameters: [$id],
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'required' => ['reason'], 'properties' => ['reason' => ['type' => 'string', 'maxLength' => 250]]]]]), required: true),
        )));
        $paths = $api->getPaths();
        $paths->addPath('/api/admin/newsletter/lists', new PathItem(
            get: new Operation(operationId: 'newsletter_list_overview', tags: ['Newsletter'], responses: ['200' => $json('Lists with member counts and segments with their confirmed count; requires newsletter.subscribers.read.'), '403' => new Response(self::FORBIDDEN)], summary: 'The Lists tab.'),
            post: new Operation(
                operationId: 'newsletter_list_create',
                tags: ['Newsletter'],
                responses: ['201' => $json('The list; requires newsletter.subscribers.write.'), '403' => new Response(self::FORBIDDEN), '409' => new Response('The key is taken.'), '422' => new Response('A key or name is invalid.')],
                summary: 'Creates a list.',
                requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'required' => ['key', 'names'], 'properties' => ['key' => ['type' => 'string', 'pattern' => '^[a-z0-9][a-z0-9-]{0,39}$'], 'names' => ['type' => 'object', 'description' => 'Name per site language.'], 'public' => ['type' => 'boolean']]]]]), required: true),
            ),
        ));
        $paths->addPath('/api/admin/newsletter/lists/{id}', new PathItem(
            put: new Operation(operationId: 'newsletter_list_update', tags: ['Newsletter'], responses: ['200' => $json('The list; requires newsletter.subscribers.write.'), '403' => new Response(self::FORBIDDEN), '409' => new Response('The key is taken.'), '422' => new Response('A key or name is invalid.')], summary: 'Changes a list.', parameters: [$id]),
            delete: new Operation(operationId: 'newsletter_list_delete', tags: ['Newsletter'], responses: ['204' => new Response('Deleted with its memberships; idempotent; requires newsletter.subscribers.write.'), '403' => new Response(self::FORBIDDEN), '409' => new Response('`in_use`: an unfinished campaign targets it.')], summary: 'Deletes a list.', parameters: [$id]),
        ));
        $paths->addPath('/api/admin/newsletter/segments', new PathItem(post: new Operation(
            operationId: 'newsletter_segment_create',
            tags: ['Newsletter'],
            responses: ['201' => $json('The segment with its confirmed count; requires newsletter.subscribers.write.'), '403' => new Response(self::FORBIDDEN), '422' => new Response('A criterion is invalid; only list, locale, source, from and to exist.')],
            summary: 'Saves a filter.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'required' => ['name', 'criteria'], 'properties' => ['name' => ['type' => 'string'], 'criteria' => ['type' => 'object']]]]]), required: true),
        )));
        $paths->addPath('/api/admin/newsletter/segments/{id}', new PathItem(
            put: new Operation(operationId: 'newsletter_segment_update', tags: ['Newsletter'], responses: ['200' => $json('The segment; requires newsletter.subscribers.write.'), '403' => new Response(self::FORBIDDEN), '422' => new Response('A criterion is invalid.')], summary: 'Changes a saved filter.', parameters: [$id]),
            delete: new Operation(operationId: 'newsletter_segment_delete', tags: ['Newsletter'], responses: ['204' => new Response('Deleted; campaigns keep their copy of the criteria; requires newsletter.subscribers.write.'), '403' => new Response(self::FORBIDDEN)], summary: 'Deletes a saved filter.', parameters: [$id]),
        ));
        $name = ['type' => 'string', 'nullable' => true, 'maxLength' => 120, 'description' => 'Optional literal name, trimmed and NFC-normalized; no controls or line breaks. Null or blank removes it; omitted on update preserves it.'];
        $public = static fn (string $description): Response => new Response($description, content: new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'required' => ['name'], 'properties' => ['name' => $name]]]]));
        $paths->addPath('/api/newsletter/lists', new PathItem(get: new Operation(operationId: 'newsletter_public_lists', tags: ['Newsletter'], responses: ['200' => new Response('Sending is ready and at least one public list exists; available is true and only public lists are returned.', content: new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'required' => ['available', 'lists'], 'properties' => ['available' => ['type' => 'boolean'], 'lists' => ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['id', 'key', 'names'], 'properties' => ['id' => ['type' => 'string', 'format' => 'uuid'], 'key' => ['type' => 'string'], 'names' => ['type' => 'object', 'additionalProperties' => ['type' => 'string']]]]]]]]])), '404' => new Response('The newsletter module or offer is unavailable.', content: new \ArrayObject(Resource\NewsletterSubscription::PROBLEM))], summary: 'Public newsletter lists.', description: 'GET and HEAD return 404 like an off module when sending is blocked or no public list exists. Existing token actions remain available.')));
        $paths->addPath('/api/newsletter/preferences/read', new PathItem(post: new Operation(
            operationId: 'newsletter_preferences_read',
            tags: ['Newsletter'],
            responses: ['200' => $public('The masked address, nullable name, language and offered lists with the subscribed flag. Token-scoped; no-store.'), '404' => new Response('Unknown token.'), '410' => new Response('`link_expired`: a genuine but outdated link; the page asks for a newer mail.')],
            summary: 'Reads the preference centre of the owner of a preference token.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'required' => ['token'], 'properties' => ['token' => ['type' => 'string']]]]]), required: true),
        )));
        $paths->addPath('/api/newsletter/preferences', new PathItem(post: new Operation(
            operationId: 'newsletter_preferences_update',
            tags: ['Newsletter'],
            responses: ['204' => new Response('Changed; identical for a valid, an unknown and an expired token.'), '422' => new Response('An unsupported language, malformed body or invalid name (fixed violation field name, code invalid; no input echoed).')],
            summary: 'Changes the optional name, lists and language of the owner of a preference token.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'required' => ['token', 'locale', 'lists'], 'properties' => ['name' => $name, 'token' => ['type' => 'string'], 'locale' => ['type' => 'string'], 'lists' => ['type' => 'array', 'items' => ['type' => 'string']]]]]]), required: true),
        )));

        return $api;
    }
}
