<?php

declare(strict_types=1);

namespace App\Tests\Functional\Contact;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Tests\Support\ContactRequests;
use App\Tests\Support\ProbeIntakeCounter;
use App\Tests\Support\ProbeKernel;
use App\Tests\Support\RecordingContactRequestHandler;
use Doctrine\DBAL\Schema\Column;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Process\Process;

/** With the probe kernel: a handler of ContactRequestReceived (R-31-03, R-95-51) and a build-out form extension (R-31-04, R-95-50). */
#[Group('critical')]
final class ContactRequestProbeTest extends ApiTestCase
{
    use ContactRequests;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    #[\Override]
    protected function tearDown(): void
    {
        RecordingContactRequestHandler::$received = [];
        RecordingContactRequestHandler::$throw = false;
        RecordingContactRequestHandler::$observe = null;
        ProbeIntakeCounter::$accepted = 0;
        parent::tearDown();
    }

    public function testTheEventIsDispatchedForNewRequestsOnlyAndAThrowingHandlerRollsTheRowBack(): void
    {
        $client = $this->client();

        $this->post($client, $this->payload($this->token()));
        $this->post($client, $this->payload($this->token(), ['email' => 'spam@example.org', 'message' => 'BUY NOW!!! BEST PRICE 100% GUARANTEED. https://a.example']));
        $this->post($client, $this->payload($this->token()));
        self::assertResponseStatusCodeSame(202);
        $rows = $this->rows();
        self::assertSame(['new', 'spam'], array_column($rows, 'status'));
        self::assertSame([$rows[0]['id']], RecordingContactRequestHandler::$received, 'One event for the new request, none for spam or the double POST.');

        RecordingContactRequestHandler::$throw = true;
        $response = $this->post($client, $this->payload($this->token(), ['email' => 'third@example.org', 'message' => 'The handler fails for this one and the row must not survive.']));

        self::assertResponseStatusCodeSame(500);
        self::assertResponseHeaderSame('content-type', 'application/problem+json');
        self::assertSame(['type' => 'about:blank', 'title' => 'Internal Server Error', 'status' => 500, 'detail' => 'An internal error occurred. Please try again later.'], $response->toArray(false));
        self::assertCount(2, RecordingContactRequestHandler::$received, 'The handler ran inside the transaction.');
        self::assertSame(2, $this->rowsIn('contact_request'), 'The insert is rolled back with the failed handler.');
        self::assertSame(0, $this->rowsIn('messenger_messages'));
    }

    public function testAFailureAfterThePlannedMailsRollsBackTheRequestItsIntentsAndTheirQueueRows(): void
    {
        $client = $this->client();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $this->post($client, $this->payload($this->token()));
        self::assertSame([1, 1, 1], [$this->rowsIn('contact_request'), $this->rowsIn('mail_intent'), $this->rowsIn('messenger_messages')]);

        $seen = [];
        RecordingContactRequestHandler::$observe = function () use (&$seen): void {
            $seen = [$this->rowsIn('contact_request'), $this->rowsIn('mail_intent'), $this->rowsIn('messenger_messages')];
        };
        RecordingContactRequestHandler::$throw = true;
        $this->post($client, $this->payload($this->token(), ['email' => 'third@example.org', 'message' => 'The handler fails after the mails were planned.']));

        self::assertResponseStatusCodeSame(500);
        self::assertSame([2, 2, 2], $seen, 'Inside the transaction the second request and its intent existed.');
        self::assertSame([1, 1, 1], [$this->rowsIn('contact_request'), $this->rowsIn('mail_intent'), $this->rowsIn('messenger_messages')], 'The rollback leaves neither row nor intent nor queue row.');
    }

    #[Group('serial')]
    public function testDeclaredExtensionFieldsAreValidatedStoredInExtraAndListedInTheOpenApiDocument(): void
    {
        $client = $this->client();
        $extra = ['probe_company' => 'Acme Ltd', 'to' => 'attacker@example.invalid', 'cc' => 'cc@example.invalid', 'from' => 'spoof@example.invalid', 'undeclared' => 'dropped'];

        $this->post($client, $this->payload($this->token(), ['extra' => $extra]));

        self::assertResponseStatusCodeSame(202);
        $row = $this->rows()[0];
        self::assertSame(array_diff_key($extra, ['undeclared' => 1]), json_decode((string) $row['extra'], true), 'Declared keys are stored as data in `extra`, undeclared ones are dropped.');
        self::assertSame(self::CLIENT_EMAIL, $row['email'], 'The visitor address stays the only address of the record.');
        $columns = array_map(static fn (Column $column): string => $column->getObjectName()->getIdentifier()->getValue(), $this->connection()->createSchemaManager()->introspectTableColumnsByUnquotedName('contact_request'));
        sort($columns);
        self::assertSame([
            'assignee_id',
            'content_hash',
            'created_at',
            'email',
            'extra',
            'id',
            'ip_hash',
            'locale',
            'message',
            'name',
            'prior_status',
            'reply_updated_at',
            'reply_warning',
            'restored_at',
            'status',
            'subject',
            'thread_order',
            'unread_reply',
        ], $columns, 'Assignment, restore time and thread ordering stay internal; '
            . 'no recipient, header or sender column exists for an extension to reach (R-95-50).');

        $response = $this->post($client, $this->payload($this->token(), ['email' => 'second@example.org', 'extra' => ['probe_company' => str_repeat('c', 101)]]));
        self::assertResponseStatusCodeSame(422);
        self::assertSame([['field' => 'extra.probe_company', 'code' => 'too_long']], $response->toArray(false)['violations']);
        self::assertSame(1, $this->rowsIn('contact_request'));

        self::assertInstanceOf(KernelInterface::class, self::$kernel);
        // Keep the probe export's compiler and schema metadata out of the shared PHPUnit process.
        // The isolated schema export can exceed the CLI default of 128 MB.
        $export = new Process([PHP_BINARY, '-d', 'memory_limit=512M', 'tests/Support/kernel-console.php', 'probe-openapi'], self::$kernel->getProjectDir(), ['APP_ENV' => 'test'], timeout: 30);
        self::assertSame(0, $export->run(), $export->getErrorOutput());
        $document = json_decode($export->getOutput(), true, 512, \JSON_THROW_ON_ERROR);
        $schema = $document['components']['schemas']['ContactRequest']['properties']['extra'];
        // Fields a build-out registers beside the probe extension may be listed too; the probe's own fields must be listed exactly.
        self::assertSame(['probe_company', 'to', 'cc', 'from'], array_keys(array_intersect_key($schema['properties'], ['probe_company' => 1, 'to' => 1, 'cc' => 1, 'from' => 1])));
        self::assertSame(['type' => 'string', 'maxLength' => 100], $schema['properties']['probe_company']);
        self::assertFalse($schema['additionalProperties']);
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ProbeKernel('test', true);
    }
}
