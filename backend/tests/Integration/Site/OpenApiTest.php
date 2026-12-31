<?php

declare(strict_types=1);

namespace App\Tests\Integration\Site;

use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Process\Process;

#[Group('critical')]
final class OpenApiTest extends KernelTestCase
{
    public function testCommentsDocumentOnlyThePublicThreadAndRequirePurposeBoundTokens(): void
    {
        $kernel = self::bootKernel();
        $file = $kernel->getProjectDir() . '/../docs/api/openapi.json';
        $doc = json_decode((string) file_get_contents($file), true, flags: \JSON_THROW_ON_ERROR);
        $schemas = $doc['components']['schemas'];
        $fields = ['id', 'name', 'kind', 'createdAt', 'edited', 'message', 'replies'];

        foreach (['PublicCommentThread', 'PublicCommentReply'] as $name) {
            self::assertSame($fields, array_keys($schemas[$name]['properties']));
            self::assertFalse($schemas[$name]['additionalProperties']);
        }
        $items = $schemas['CommentCollection']['properties']['items']['items'];
        self::assertSame('#/components/schemas/PublicCommentThread', $items['$ref']);
        self::assertSame(
            'Requested page; beyond pages returns HTTP 404, as for public post listings.',
            $schemas['CommentCollection']['properties']['page']['description'],
        );
        self::assertSame(0, $schemas['PublicCommentReply']['properties']['replies']['maxItems']);

        foreach (['ts0', 'ts', 'nonce', 'sig'] as $field) {
            self::assertContains($field, $schemas['CommentSubmission']['required']);
        }
    }

    #[Group('serial')]
    public function testCommittedOpenApiMatchesAFreshExport(): void
    {
        $kernel = self::bootKernel();
        $root = $kernel->getProjectDir() . '/..';
        // A build-out (.starter.lock) owns its export: its extensions change the contact schema, and the starter file is not its to edit (#1129).
        $committed = is_file($root . '/.starter.lock') ? $root . '/docs/project/api/openapi.json' : $root . '/docs/api/openapi.json';
        self::assertFileExists($committed, 'Write it with: php -d memory_limit=512M bin/console api:openapi:export --output=' . $committed);
        $file = tempnam(sys_get_temp_dir(), 'basic-openapi-');
        self::assertIsString($file);

        try {
            // Encoding the schema exceeds 128 MB. The isolated child needs its own 512 MB limit like PHPUnit.
            $command = new Process([PHP_BINARY, '-d', 'memory_limit=512M', 'bin/console', 'api:openapi:export', '--env=test', '--output=' . $file], $kernel->getProjectDir(), ['APP_ENV' => 'test'], timeout: 30);
            self::assertSame(0, $command->run(), $command->getErrorOutput());
            self::assertFileEquals($committed, $file);
        } finally {
            unlink($file);
        }
    }

    public function testContentLifecycleDocumentsVersionedRecoveryAndGuardedPurge(): void
    {
        $kernel = self::bootKernel();
        $doc = json_decode((string) file_get_contents($kernel->getProjectDir() . '/../docs/api/openapi.json'), true, flags: \JSON_THROW_ON_ERROR);

        foreach (['trash', 'restore'] as $action) {
            $operation = $doc['paths']['/api/admin/blog/posts/{id}/' . $action]['post'];
            $schema = $operation['requestBody']['content']['application/json']['schema'];
            self::assertSame(['version'], $schema['required']);
            self::assertFalse($schema['additionalProperties']);
            self::assertSame(1, $schema['properties']['version']['minimum']);
            self::assertStringContainsString('blog.delete', $operation['summary']);
            self::assertArrayNotHasKey('get', $doc['paths']['/api/admin/blog/posts/{id}/' . $action]);
        }
        self::assertStringContainsString('already trashed', $doc['paths']['/api/admin/blog/posts/{id}']['delete']['summary']);
        self::assertSame('boolean', $doc['components']['schemas']['BlogRecord']['properties']['trashed']['type']);
        self::assertSame('integer', $doc['components']['schemas']['ContentAdmin']['properties']['trashTotal']['type']);
    }

    public function testReplyPageItemsHaveAnExplicitSchemaAndTheIndependentJsonCapIsDocumented(): void
    {
        $kernel = self::bootKernel();
        $doc = json_decode((string) file_get_contents($kernel->getProjectDir() . '/../docs/api/openapi.json'), true, flags: \JSON_THROW_ON_ERROR);
        self::assertSame('#/components/schemas/ContactReplyResult', $doc['components']['schemas']['ContactReplyPage']['properties']['items']['items']['$ref']);
        self::assertStringContainsString('100000 bytes', $doc['paths']['/api/admin/contact-requests/{id}/replies']['post']['requestBody']['description']);
    }

    public function testCampaignPreviewAndTestShareAClosedSyntheticNameSelector(): void
    {
        $kernel = self::bootKernel();
        $doc = json_decode((string) file_get_contents($kernel->getProjectDir() . '/../docs/api/openapi.json'), true, flags: \JSON_THROW_ON_ERROR);

        foreach (['/preview', '/{id}/test'] as $path) {
            $operation = $doc['paths']['/api/admin/newsletter/campaigns' . $path]['post'];
            $schema = $operation['requestBody']['content']['application/json']['schema'];
            self::assertFalse($schema['additionalProperties']);
            self::assertSame(['sample', 'none'], $schema['properties']['nameVariant']['enum']);
            self::assertSame('sample', $schema['properties']['nameVariant']['default']);
            self::assertSame('none', $schema['properties']['nameVariant']['example']);
            self::assertNotContains('nameVariant', $schema['required']);
            self::assertStringContainsString('invalid_request', $operation['responses']['200']['description']);
        }
    }

    public function testConversationAndComposerFieldsAreDocumented(): void
    {
        $kernel = self::bootKernel();
        $doc = json_decode((string) file_get_contents($kernel->getProjectDir() . '/../docs/api/openapi.json'), true, flags: \JSON_THROW_ON_ERROR);
        $parameters = array_column($doc['paths']['/api/admin/contact-requests/{id}/conversation']['get']['parameters'], 'schema', 'name');
        self::assertSame(1, $parameters['page']['default']);
        self::assertSame(20, $parameters['limit']['default']);
        self::assertSame(['customerReply', 'reply', 'note', 'status', 'assignment', 'trash', 'restore'], $doc['components']['schemas']['ContactConversationPage']['properties']['items']['items']['properties']['kind']['enum']);

        foreach (['replies', 'reply-preview'] as $endpoint) {
            self::assertSame(['type' => 'boolean', 'default' => true, 'description' => 'Append the original request below the editable answer.'], $doc['paths']['/api/admin/contact-requests/{id}/' . $endpoint]['post']['requestBody']['content']['application/json']['schema']['properties']['quote']);
        }

        foreach (['greeting', 'mailLanguage'] as $field) {
            self::assertSame('string', $doc['components']['schemas']['ContactRequestDetail']['properties'][$field]['type']);
        }
    }

    public function testRecipientAggregatesAreObjectsAndLimitsDescribeBothOutboxKinds(): void
    {
        $kernel = self::bootKernel();
        $doc = json_decode((string) file_get_contents($kernel->getProjectDir() . '/../docs/api/openapi.json'), true, flags: \JSON_THROW_ON_ERROR);
        $outbox = $doc['components']['schemas']['MailOutboxRecipients']['properties']['aggregate'];
        self::assertSame(['object', 'null'], $outbox['type']);
        self::assertSame(['type' => 'integer'], $outbox['additionalProperties']);
        self::assertArrayNotHasKey('items', $outbox);
        self::assertArrayNotHasKey('/api/admin/newsletter/campaigns/{id}/failures', $doc['paths']);
        $campaign = $doc['paths']['/api/admin/newsletter/campaigns/{id}/recipients']['get'];
        $aggregate = $campaign['responses']['200']['content']['application/json']['schema']['properties']['aggregate'];
        self::assertSame(['type' => 'object', 'additionalProperties' => ['type' => 'integer']], $aggregate);
        $campaignParameters = array_column($campaign['parameters'], 'schema', 'name');
        self::assertSame(50, $campaignParameters['limit']['maximum']);
        $outboxParameters = array_column($doc['paths']['/api/admin/outbox/{id}/recipients']['get']['parameters'], null, 'name');
        self::assertSame(100, $outboxParameters['limit']['schema']['maximum']);
        self::assertSame('Maximum 50 for campaign ids; maximum 100 for standalone mail ids. Larger values return 422.', $outboxParameters['limit']['description']);
    }

    public function testMediaContractDocumentsConfirmationAndReadonlyMetadata(): void
    {
        $kernel = self::bootKernel();
        $doc = json_decode((string) file_get_contents($kernel->getProjectDir() . '/../docs/api/openapi.json'), true, flags: \JSON_THROW_ON_ERROR);
        $parameters = array_column($doc['paths']['/api/admin/media']['get']['parameters'], 'schema', 'name');
        self::assertSame(200, $parameters['q']['maxLength']);
        self::assertSame(['date', 'name', 'size'], $parameters['sort']['enum']);
        self::assertSame(['asc', 'desc'], $parameters['order']['enum']);

        foreach (['filename', 'originalBytes', 'mime', 'uploadedAt'] as $field) {
            self::assertTrue($doc['components']['schemas']['MediaItem']['properties'][$field]['readOnly']);
        }
        $delete = array_column($doc['paths']['/api/admin/media/{id}']['delete']['parameters'], null, 'name');
        self::assertTrue($delete['version']['required']);
        self::assertArrayHasKey('confirm', $delete);
        self::assertArrayHasKey('usageRevision', $delete);
        self::assertSame(['items', 'revision'], $doc['components']['schemas']['MediaUsages']['required']);
        self::assertSame(['variants', 'alt'], $doc['components']['schemas']['PublicTeaserMedia']['required']);
        self::assertFalse($doc['components']['schemas']['PublicTeaserMedia']['additionalProperties']);
        self::assertSame(['string', 'null'], $doc['components']['schemas']['BlogPost']['properties']['teaserCaption']['type']);
        self::assertArrayNotHasKey('teaserCaption', $doc['components']['schemas']['PublicBlogSummary']['properties']);

        foreach (['get', 'head'] as $method) {
            $document = array_column($doc['paths']['/media/{id}/{profile}/{name}.{extension}'][$method]['parameters'], null, 'name');
            self::assertTrue($document['extension']['required']);
            self::assertSame(['pdf', 'tgz', 'zip'], $document['extension']['schema']['enum']);
            // A public address can carry a name; under another name the answer is a redirect (#2596).
            self::assertSame('^[a-z0-9][a-z0-9-]{0,79}$', $document['name']['schema']['pattern']);
            self::assertArrayHasKey('301', $doc['paths']['/media/{id}/{profile}/{name}.{extension}'][$method]['responses']);
            $named = $doc['paths']['/media/{id}/{profile}/{name}-{width}.webp'][$method];
            self::assertSame(['id', 'profile', 'name', 'width'], array_column($named['parameters'], 'name'));
            self::assertSame(['200', '206', '301', '304', '401', '403', '404', '416', '503'], array_map(strval(...), array_keys($named['responses'])));
            // The plain address serves the bytes of an image without a name and moves once the image has one.
            self::assertSame(array_keys($named['responses']), array_keys($doc['paths']['/media/{id}/{profile}/{width}.webp'][$method]['responses']));
        }
    }

    public function testOperatorContactsAreMaskedSchemasAndEveryReferenceResolves(): void
    {
        $kernel = self::bootKernel();
        $document = json_decode((string) file_get_contents($kernel->getProjectDir() . '/../docs/api/openapi.json'), true, 512, \JSON_THROW_ON_ERROR);
        $operator = $document['components']['schemas']['OperatorPublic'];

        self::assertContains('website', $operator['required']);
        self::assertSame(['string', 'null'], $operator['properties']['website']['type']);
        self::assertContains('developer', $operator['required']);
        $developer = $operator['properties']['developer'];
        self::assertSame(['object', 'null'], $developer['type']);
        self::assertFalse($developer['additionalProperties']);
        self::assertSame(['company', 'street', 'postalCode', 'city', 'countryCode', 'phone', 'email', 'url'], $developer['required']);
        self::assertSame($developer['required'], array_keys($developer['properties']));
        $masked = ['type' => 'object', 'additionalProperties' => false, 'required' => ['kind', 'parts'], 'properties' => ['kind' => ['type' => 'string', 'enum' => ['email', 'phone', 'mobile', 'whatsapp', 'fax']], 'parts' => ['type' => 'array', 'items' => ['type' => 'string']]]];

        foreach (['phone', 'email'] as $kind) {
            self::assertSame([
                ...$masked,
                'type'       => ['object', 'null'],
                'properties' => [...$masked['properties'], 'kind' => ['type' => 'string', 'enum' => [$kind]]],
            ], $developer['properties'][$kind], $kind);
        }
        self::assertSame(['email', 'phone', 'mobile', 'whatsapp', 'fax'], array_keys($operator['properties']['contacts']['properties']));

        foreach ($operator['properties']['contacts']['properties'] as $kind => $schema) {
            self::assertSame($masked, $schema, $kind);
        }
        self::assertArrayNotHasKey('required', $operator['properties']['contacts'], 'Unset contact kinds are omitted, so none is required.');
        self::assertArrayNotHasKey('/api/operator/contact', $document['paths'], 'The reveal endpoint is removed (R-95-03).');

        $references = [];
        array_walk_recursive($document, static function (mixed $value, mixed $key) use (&$references): void {
            if ('$ref' === $key && \is_string($value)) {
                $references[] = $value;
            }
        });
        self::assertNotEmpty($references);

        foreach ($references as $reference) {
            self::assertMatchesRegularExpression('~^#/components/schemas/([A-Za-z.]+)$~', $reference);
            self::assertArrayHasKey(substr($reference, \strlen('#/components/schemas/')), $document['components']['schemas'], $reference);
        }
    }

    public function testTheContactEndpointDocumentsItsAnswersAndItsPayload(): void
    {
        $kernel = self::bootKernel();
        $document = json_decode((string) file_get_contents($kernel->getProjectDir() . '/../docs/api/openapi.json'), true, 512, \JSON_THROW_ON_ERROR);
        $post = $document['paths']['/api/contact']['post'];

        self::assertSame([202, 400, 413, 415, 422, 429, 503], array_keys($post['responses']));
        self::assertSame(['post'], array_keys($document['paths']['/api/contact']));
        self::assertSame('#/components/schemas/ContactRequest', $post['requestBody']['content']['application/json']['schema']['$ref']);
        $schema = $document['components']['schemas']['ContactRequest'];
        self::assertSame(['name', 'email', 'message', 'ts0', 'ts', 'nonce', 'sig'], $schema['required']);
        self::assertSame(['name', 'email', 'subject', 'message', 'consent', 'locale', 'hp', 'ts0', 'ts', 'nonce', 'sig', 'extra', 'challenge', 'attachments'], array_keys($schema['properties']));
        self::assertSame('boolean', $schema['properties']['consent']['type']);
        self::assertStringContainsString('ignored otherwise', $schema['properties']['consent']['description']);
        $contact = $document['components']['schemas']['Site']['properties']['contact'];
        self::assertFalse($contact['additionalProperties']);
        self::assertSame(['requireAcknowledgement'], $contact['required']);
        self::assertSame(['requireAcknowledgement'], array_keys($contact['properties']));
        self::assertSame('boolean', $contact['properties']['requireAcknowledgement']['type']);
        // The starter registers no extension; a build-out's fields (docs/extension-points.md) are documented below `properties` and never change the rest of the contract.
        $extra = $schema['properties']['extra'];
        self::assertSame(['type' => 'object', 'additionalProperties' => false], array_intersect_key($extra, ['type' => 1, 'additionalProperties' => 1]));
        self::assertIsArray($extra['properties']);

        foreach ($extra['properties'] as $name => $field) {
            self::assertIsString($name);
            self::assertArrayHasKey('type', $field, \sprintf('The extension field "%s" is documented with a schema type.', $name));
        }
        self::assertSame(['accepted'], $document['components']['schemas'][substr($post['responses']['202']['content']['application/json']['schema']['$ref'], \strlen('#/components/schemas/'))]['properties']['status']['enum']);
    }

    public function testAnIssuedTokenMatchesTheExportedSchemas(): void
    {
        $kernel = self::bootKernel();
        $document = json_decode((string) file_get_contents($kernel->getProjectDir() . '/../docs/api/openapi.json'), true, 512, \JSON_THROW_ON_ERROR);
        $tokens = self::getContainer()->get(\App\Core\Shared\Application\FormTokens::class);
        self::assertInstanceOf(\App\Core\Shared\Application\FormTokens::class, $tokens);
        $token = $tokens->issue('contact');
        $values = ['ts0' => (string) $token->ts0, 'ts' => (string) $token->ts, 'nonce' => $token->nonce, 'sig' => $token->sig];
        $checked = 0;

        foreach ($document['paths']['/api/forms/token']['get']['parameters'] as $parameter) {
            if (isset($values[$parameter['name']])) {
                self::assertMatchesRegularExpression('/' . $parameter['schema']['pattern'] . '/', $values[$parameter['name']], $parameter['name']);
                ++$checked;
            }
        }

        self::assertContains('nonce', $document['components']['schemas']['FormToken']['required']);
        $properties = $document['components']['schemas']['FormToken']['properties'];
        self::assertGreaterThanOrEqual($properties['ts0']['minimum'], $token->ts0);
        self::assertLessThanOrEqual($properties['ts0']['maximum'], $token->ts0);
        self::assertLessThanOrEqual($properties['ts']['maximum'], $token->ts);
        self::assertMatchesRegularExpression('/' . $properties['sig']['pattern'] . '/', $token->sig);
        self::assertMatchesRegularExpression('/' . $properties['nonce']['pattern'] . '/', $token->nonce);
        self::assertSame(4, $checked);
    }
}
