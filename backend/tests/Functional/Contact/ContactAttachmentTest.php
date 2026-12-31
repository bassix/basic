<?php

declare(strict_types=1);

namespace App\Tests\Functional\Contact;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Contact\Application\ContactAttachmentFiles;
use App\Core\Contact\Application\ContactAttachmentOwner;
use App\Core\Contact\Application\ContactAttachmentPolicy;
use App\Core\Contact\Application\ContactAttachments;
use App\Core\Contact\Application\ContactAttachmentTypes;
use App\Core\Contact\Application\ContactSubmissionContent;
use App\Core\Contact\Application\ReceiveContactAttachment;
use App\Core\Contact\Application\SubmitContactRequest;
use App\Core\Contact\Presentation\Api\ContactAttachmentProcessor;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\AntiSpam\AntiSpamInterface;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Site\Application\SiteBrandReader;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Tests\Support\AttachmentSamples as Sample;
use App\Tests\Support\ContactRequests;
use App\Tests\Support\StaffAccounts;
use App\Tests\Unit\Media\DocumentCheckTest;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\HttpFoundation\File\UploadedFile;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * Attachments of a contact request end to end (#1027, R-95-40 to R-95-47): the upload step refuses what it must before it
 * stores anything, an upload token works once and only for the form session that obtained it, the download needs
 * `contact.read` and never reveals another request's file, and the files leave with their request. The test kernel runs with
 * attachments on, two files and 64 KiB at most (`when@test` of config/services.yaml). The storage is shared with the other
 * test workers, so the proof is about the files of the very rows this test made, never a listing of the directory.
 */
#[Group('critical')]
final class ContactAttachmentTest extends ApiTestCase
{
    use ContactRequests;
    use StaffAccounts;

    private const string ORIGIN = 'http://localhost';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private string $scratch = '';

    protected function setUp(): void
    {
        $this->scratch = sys_get_temp_dir() . '/contact-attachment-' . bin2hex(random_bytes(6));
        new Filesystem()->mkdir($this->scratch);
    }

    protected function tearDown(): void
    {
        // The storage is shared with the other workers: remove exactly the files of this test's rows.
        $files = self::getContainer()->get(ContactAttachmentFiles::class);

        foreach ($this->connection()->fetchFirstColumn('SELECT id FROM contact_attachment') as $id) {
            $files->remove((string) $id);
        }
        new Filesystem()->remove($this->scratch);
        parent::tearDown();
    }

    /** @return iterable<string, array{string, string}> */
    public static function refusedUploads(): iterable
    {
        yield 'html renamed pdf' => ['<!doctype html><script>alert("ATTACHMENT_CANARY")</script>', 'plan.pdf'];

        yield 'png renamed pdf' => [(string) file_get_contents(\dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png'), 'plan.pdf'];

        yield 'html before the pdf header' => ["<html><script>ATTACHMENT_CANARY</script></html>\n" . DocumentCheckTest::pdf(), 'plan.pdf'];

        yield 'truncated pdf' => ["%PDF-1.4\n1 0 obj\n<< >>\nendobj\n", 'plan.pdf'];

        yield 'pdf under a type the policy does not allow' => [DocumentCheckTest::pdf(), 'plan.png'];

        yield 'pdf behind a second extension' => [DocumentCheckTest::pdf(), 'plan.pdf.exe'];

        yield 'pdf without an extension' => [DocumentCheckTest::pdf(), 'plan'];

        yield 'empty file' => ['', 'plan.pdf'];

        yield 'macro-enabled workbook as xlsx' => [Sample::xlsx(['xl/vbaProject.bin' => 'MZ']), 'plan.xlsx'];

        yield 'xlsx with a traversal entry' => [Sample::xlsx(['../../evil.xml' => '<x/>']), 'plan.xlsx'];

        yield 'workbook under the docx extension' => [Sample::xlsx(), 'plan.docx'];

        yield 'executable renamed dwg' => ["MZ\x90\x00\x03" . str_repeat("\0", 400), 'plan.dwg'];

        yield 'html renamed dxf' => ['<!doctype html><script>alert("ATTACHMENT_CANARY")</script>', 'plan.dxf'];
    }

    #[DataProvider('refusedUploads')]
    public function testASpoofedOrMalformedFileIsRefusedAndLeavesNoRow(string $content, string $name): void
    {
        $client = $this->client();
        $response = $this->upload($client, $content, $name);

        self::assertSame(422, $response->getStatusCode(), $response->getContent(false));
        self::assertSame([['field' => 'file', 'code' => 'invalid']], $response->toArray(false)['violations']);
        self::assertStringNotContainsString('ATTACHMENT_CANARY', $response->getContent(false));
        self::assertSame(0, $this->rowsIn('contact_attachment'));
    }

    public function testAnOverLimitFileIsRefusedBeforeItsContentIsLookedAt(): void
    {
        $limit = self::getContainer()->get(ContactAttachmentPolicy::class)->maxBytes;
        $client = $this->client();

        // Not a PDF at all: only a size check that runs first can answer 413 instead of 422.
        $response = $this->upload($client, str_repeat('A', $limit + 1), 'plan.pdf');
        self::assertSame(413, $response->getStatusCode(), $response->getContent(false));
        self::assertSame(0, $this->rowsIn('contact_attachment'));

        self::assertSame(201, $this->upload($client, $this->pdf($limit), 'plan.pdf')->getStatusCode(), 'A file exactly at the limit is accepted.');
    }

    public function testAnUploadNeedsTheSiteOriginTheHeaderOfAScriptedFormAndAnEnabledBuildOut(): void
    {
        $client = $this->client();
        $path = $this->scratch . '/plan.pdf';
        file_put_contents($path, $this->pdf());
        $fields = ['extra' => ['parameters' => $this->token(), 'files' => ['file' => new UploadedFile($path, 'plan.pdf', 'application/pdf', test: true)]]];

        self::assertSame(403, $client->request('POST', '/api/contact/attachments', ['headers' => ['Accept' => 'application/json', 'Content-Type' => 'multipart/form-data', 'X-Requested-With' => 'XMLHttpRequest']] + $fields)->getStatusCode(), 'No Origin.');
        self::assertSame(403, $client->request('POST', '/api/contact/attachments', ['headers' => ['Accept' => 'application/json', 'Content-Type' => 'multipart/form-data', 'Origin' => 'https://evil.example']] + $fields)->getStatusCode(), 'No X-Requested-With, foreign Origin.');
        self::assertSame(0, $this->rowsIn('contact_attachment'));
    }

    public function testTheChainRunsHoneypotTokenAndLimitsBeforeAnythingIsStored(): void
    {
        $client = $this->client();

        // A filled honeypot is answered like a success and stores nothing; the token never gets looked at.
        $decoy = $this->upload($client, $this->pdf(), 'plan.pdf', ['hp' => 'bot'] + ['ts0' => 1, 'ts' => 1, 'nonce' => 'x', 'sig' => 'y']);
        self::assertSame(201, $decoy->getStatusCode());
        self::assertSame(32, \strlen($decoy->toArray()['token']));
        self::assertSame(0, $this->rowsIn('contact_attachment'));

        $forged = $this->token();
        $forged['sig'] = str_repeat('0', 64);
        self::assertSame(['token_invalid', 422], $this->problem($this->upload($client, $this->pdf(), 'plan.pdf', $forged)));

        $expired = self::forge(self::now() - 3 * 3600, self::now() - 3 * 3600);
        self::assertSame(['token_expired', 422], $this->problem($this->upload($client, $this->pdf(), 'plan.pdf', $expired)));
        self::assertSame(0, $this->rowsIn('contact_attachment'));
    }

    public function testTheUploadLimitAnswers429AfterTwentyUploadsAnHourAndAFormSessionHoldsAtMostTheAllowedFiles(): void
    {
        $client = $this->client();
        $policy = self::getContainer()->get(ContactAttachmentPolicy::class);

        $held = 2 * $policy->maxFiles;

        for ($index = 1; $index <= $held; ++$index) {
            self::assertSame(201, $this->upload($client, $this->pdf('% ' . $index . "\n"), 'plan-' . $index . '.pdf')->getStatusCode(), 'A form session may hold twice the files of a request, so that a file can be replaced.');
        }
        $extra = $this->upload($client, $this->pdf('% extra' . "\n"), 'extra.pdf');
        self::assertSame(422, $extra->getStatusCode(), 'More pending files than the cap for one form session.');
        self::assertSame($held, $this->rowsIn('contact_attachment'));

        $other = self::forge(self::now() - 90, self::now() - 90);
        $status = 0;

        for ($index = $held + 1; $index <= 30 && 429 !== $status; ++$index) {
            $status = $this->upload($client, $this->pdf('% other' . $index . "\n"), 'other.pdf', $other)->getStatusCode();
        }
        self::assertSame(429, $status);
        self::assertSame(2 * $held, $this->rowsIn('contact_attachment'), 'A refused upload stores nothing.');
    }

    public function testCorrectedSubmissionAddsTheForgottenUploadOnce(): void
    {
        $client = $this->client();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $token = $this->token();
        self::assertSame(202, $this->post($client, $this->payload($token))->getStatusCode());
        $original = $this->rows()[0]['id'];
        $upload = $this->upload($client, $this->pdf(), 'plan.pdf', $token)->toArray();
        $corrected = $this->payload($token, ['attachments' => [$upload['token']]]);

        self::assertSame(202, $this->post($client, $corrected)->getStatusCode());
        self::assertSame(2, $this->rowsIn('contact_request'));
        $owner = $this->connection()->fetchOne('SELECT contact_id FROM contact_attachment');
        self::assertNotSame($original, $owner);
        self::assertContains($owner, array_column($this->rows(), 'id'));

        self::assertSame(202, $this->post($client, $corrected)->getStatusCode());
        self::assertSame(2, $this->rowsIn('contact_request'));
        self::assertEqualsCanonicalizing([$original, $owner], $this->connection()->fetchFirstColumn('SELECT record_id FROM mail_intent'));
    }

    public function testOnlyTheUploadingSessionCanRetryTheSameMessageWithTheSameFiles(): void
    {
        $client = $this->client();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $token = $this->token();
        $first = $this->upload($client, $this->pdf(), 'first.pdf', $token)->toArray()['token'];
        $second = $this->upload($client, $this->pdf(), 'second.pdf', $token)->toArray()['token'];
        $files = ['attachments' => [$first, $second]];
        self::assertSame(202, $this->post($client, $this->payload($token, $files))->getStatusCode());
        $original = $this->rows()[0]['id'];
        $foreign = self::forge(self::now() - 120, self::now() - 120);
        self::assertSame(422, $this->post($client, $this->payload($foreign, $files))->getStatusCode());
        self::assertSame(202, $this->post($client, $this->payload($token, ['attachments' => [$second, $first, $first]]))->getStatusCode());
        self::assertSame([$original, $original], $this->connection()->fetchFirstColumn('SELECT contact_id FROM contact_attachment'));
        self::assertSame(1, $this->rowsIn('contact_request'));
        self::assertSame(1, $this->rowsIn('mail_intent'));
    }

    public function testAnUploadIsClaimedOnceByTheFormSessionThatMadeItAndTheRequestShowsItToStaffOnly(): void
    {
        $client = $this->client();
        $upload = $this->upload($client, $this->pdf(), "Window list\r\nX-Injected: 1.pdf")->toArray();
        self::assertSame(['token', 'name', 'bytes'], array_keys($upload));
        self::assertSame('Window listX-Injected: 1.pdf', $upload['name'], 'Control characters never survive in a name.');
        $row = $this->connection()->fetchAssociative('SELECT * FROM contact_attachment');
        self::assertIsArray($row);
        self::assertNull($row['contact_id']);
        self::assertSame(hash('sha256', $upload['token']), $row['token_hash'], 'Only the hash of the token is stored.');
        self::assertNotSame($upload['token'], $row['id']);
        $files = self::getContainer()->get(ContactAttachmentFiles::class);
        $stored = $files->path((string) $row['id']);
        self::assertNotNull($stored);
        self::assertSame($this->pdf(), file_get_contents($stored));
        self::assertSame('0600', substr(\sprintf('%o', fileperms($stored)), -4));
        self::assertStringNotContainsString('Window list', $stored, 'No name of a client is ever part of a path.');

        $foreign = self::forge(self::now() - 120, self::now() - 120);
        $response = $this->post($client, $this->payload($foreign, ['attachments' => [$upload['token']]]));
        self::assertSame(422, $response->getStatusCode(), 'The token of another form session is useless.');
        self::assertSame([['field' => 'attachments', 'code' => 'invalid']], $response->toArray(false)['violations']);
        self::assertSame(0, $this->rowsIn('contact_request'), 'The refused request is not stored.');
        self::assertNull($this->connection()->fetchOne('SELECT contact_id FROM contact_attachment'));

        self::assertSame(202, $this->post($client, $this->payload($this->token(), ['attachments' => [$upload['token']]]))->getStatusCode());
        $contactId = (string) $this->connection()->fetchOne('SELECT id FROM contact_request');
        self::assertSame($contactId, $this->connection()->fetchOne('SELECT contact_id FROM contact_attachment'));

        $again = $this->post($client, $this->payload($this->token(), ['message' => 'canary-second-message-77aa a different request', 'attachments' => [$upload['token']]]));
        self::assertSame(422, $again->getStatusCode(), 'An upload token works once.');
        self::assertSame([['field' => 'attachments', 'code' => 'invalid']], $again->toArray(false)['violations']);
        self::assertSame(1, $this->rowsIn('contact_request'));
        self::assertSame($contactId, $this->connection()->fetchOne('SELECT contact_id FROM contact_attachment'));

        $admin = $this->staffClient(Profile::Contact);
        $detail = $admin->request('GET', '/api/admin/contact-requests/' . $contactId)->toArray();
        self::assertSame([['id' => $row['id'], 'name' => $upload['name'], 'mime' => 'application/pdf', 'bytes' => \strlen($this->pdf()), 'url' => '/api/admin/contact-requests/' . $contactId . '/attachments/' . $row['id']]], $detail['attachments']);

        $download = $admin->request('GET', $detail['attachments'][0]['url']);
        self::assertSame(200, $download->getStatusCode());
        self::assertSame($this->pdf(), $admin->getKernelBrowser()->getInternalResponse()->getContent());
        $headers = $download->getHeaders();
        self::assertSame('nosniff', $headers['x-content-type-options'][0]);
        self::assertSame("default-src 'none'; sandbox", $headers['content-security-policy'][0]);
        self::assertStringContainsString('no-store', $headers['cache-control'][0]);
        self::assertStringStartsWith('attachment;', $headers['content-disposition'][0]);
        self::assertArrayNotHasKey('x-injected', $headers);
    }

    /** @return iterable<string, array{string}> */
    public static function types(): iterable
    {
        foreach (array_keys(ContactAttachmentTypes::MIME) as $extension) {
            yield $extension => [$extension];
        }
    }

    #[DataProvider('types')]
    public function testEveryTypeIsStoredPrivatelyAndOnlyStaffWithContactReadDownloadsItAsAnAttachment(string $extension): void
    {
        $client = $this->client();
        $content = Sample::of($extension);
        $upload = $this->upload($client, $content, 'Plan <b>"x"</b>;\r\nX-Injected: 1.' . $extension)->toArray();
        self::assertSame(202, $this->post($client, $this->payload($this->token(), ['attachments' => [$upload['token']]]))->getStatusCode());
        $row = $this->connection()->fetchAssociative('SELECT * FROM contact_attachment');
        self::assertIsArray($row);
        $stored = self::getContainer()->get(ContactAttachmentFiles::class)->path((string) $row['id']);
        self::assertNotNull($stored);
        self::assertSame($content, file_get_contents($stored));
        self::assertSame('0600', substr(\sprintf('%o', fileperms($stored)), -4));
        self::assertStringEndsWith('/' . $row['id'], $stored, 'The stored name is the generated ID, whatever the client sent.');
        self::assertSame(ContactAttachmentTypes::MIME[$extension], $row['mime']);

        $url = '/api/admin/contact-requests/' . $row['contact_id'] . '/attachments/' . $row['id'];
        self::assertSame(401, $client->request('GET', $url)->getStatusCode());
        self::assertSame(403, $this->staffClient(Profile::Editorial)->request('GET', $url)->getStatusCode());
        $admin = $this->staffClient(Profile::Contact);
        $download = $admin->request('GET', $url);
        self::assertSame(200, $download->getStatusCode());
        self::assertSame($content, $admin->getKernelBrowser()->getInternalResponse()->getContent());
        $headers = $download->getHeaders();
        self::assertSame(ContactAttachmentTypes::MIME[$extension], $headers['content-type'][0]);
        self::assertSame('nosniff', $headers['x-content-type-options'][0]);
        self::assertSame("default-src 'none'; sandbox", $headers['content-security-policy'][0]);
        self::assertStringStartsWith('attachment;', $headers['content-disposition'][0]);
        self::assertArrayNotHasKey('x-injected', $headers);
        self::assertStringNotContainsString("\n", $headers['content-disposition'][0]);
    }

    public function testUnknownUsedAndExpiredTokensAreOneAndTheSameRefusal(): void
    {
        $client = $this->client();
        $upload = $this->upload($client, $this->pdf(), 'plan.pdf')->toArray();
        $this->connection()->executeStatement('UPDATE contact_attachment SET created_at = ?', ['2000-01-01 00:00:00']);

        $refusals = [];

        foreach ([$upload['token'], bin2hex(random_bytes(16)), 'not-a-token', ''] as $index => $token) {
            $response = $this->post($client, $this->payload($this->token(), ['email' => 'canary-refusal-' . $index . '@example.invalid', 'message' => 'canary-refusal-message ' . bin2hex(random_bytes(4)) . ' with enough text', 'attachments' => [$token]]));
            $refusals[] = [$response->getStatusCode(), $response->toArray(false)['violations'] ?? null];
        }
        self::assertSame(array_fill(0, 4, [422, [['field' => 'attachments', 'code' => 'invalid']]]), $refusals);

        $tooMany = $this->post($client, $this->payload($this->token(), ['email' => 'canary-many@example.invalid', 'message' => 'canary-many-message with enough text here', 'attachments' => ['a', 'b', 'c']]));
        self::assertSame(422, $tooMany->getStatusCode(), 'More tokens than the policy allows.');
        self::assertSame(0, $this->rowsIn('contact_request'));
    }

    public function testTheDownloadIs401WithoutASession403WithoutContactReadAnd404ForAForeignOrUnknownId(): void
    {
        [$first, $firstFile] = $this->requestWithFile('plan.pdf', '% first' . "\n");
        [$second, $secondFile] = $this->requestWithFile('list.pdf', '% second' . "\n");
        $url = static fn (string $request, string $file): string => '/api/admin/contact-requests/' . $request . '/attachments/' . $file;

        self::assertSame(401, $this->client()->request('GET', $url($first, $firstFile))->getStatusCode());

        $editor = $this->staffClient(Profile::Editorial);
        $denied = $editor->request('GET', $url($first, $firstFile));
        self::assertSame(403, $denied->getStatusCode());
        self::assertStringNotContainsString('pdf', strtolower($denied->getContent(false)));

        $contact = $this->staffClient(Profile::Contact);
        self::assertSame(200, $contact->request('GET', $url($first, $firstFile))->getStatusCode());
        self::assertSame(404, $contact->request('GET', $url($first, $secondFile))->getStatusCode(), 'The file of another request is as unknown as a missing one.');
        self::assertSame(404, $contact->request('GET', $url($second, $firstFile))->getStatusCode());
        self::assertSame(404, $contact->request('GET', $url($first, '01890000-0000-7000-8000-000000000405'))->getStatusCode());
        self::assertSame(404, $contact->request('GET', $url('01890000-0000-7000-8000-000000000404', $firstFile))->getStatusCode());
    }

    public function testDeletingTheRequestDeletesItsFilesAndKeepsTheOthers(): void
    {
        [$first, $firstFile] = $this->requestWithFile('plan.pdf', '% first' . "\n");
        [, $secondFile] = $this->requestWithFile('list.pdf', '% second' . "\n");
        $files = self::getContainer()->get(ContactAttachmentFiles::class);
        self::assertNotNull($files->path($firstFile));

        $admin = $this->staffClient(Profile::Admin);
        $requestUrl = '/api/admin/contact-requests/' . $first;
        $headers = ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json'];
        self::assertSame(409, $admin->request('DELETE', $requestUrl, ['headers' => $headers, 'body' => '{}'])->getStatusCode());
        self::assertSame(200, $admin->request('POST', $requestUrl . '/trash', ['headers' => $headers, 'body' => '{}'])->getStatusCode());
        self::assertNotNull($files->path($firstFile), 'Trash keeps original files for restore.');

        foreach (['GET', 'HEAD'] as $method) {
            self::assertSame(404, $admin->request($method, $requestUrl . '/attachments/' . $firstFile, ['headers' => ['If-None-Match' => '*', 'If-Modified-Since' => 'Wed, 01 Jan 2042 00:00:00 GMT']])->getStatusCode());
        }
        self::assertSame(200, $admin->request('POST', $requestUrl . '/restore', ['headers' => $headers, 'body' => '{}'])->getStatusCode());
        self::assertSame(200, $admin->request('GET', $requestUrl . '/attachments/' . $firstFile)->getStatusCode());
        self::assertSame(200, $admin->request('POST', $requestUrl . '/trash', ['headers' => $headers, 'body' => '{}'])->getStatusCode());
        $response = $admin->request('DELETE', '/api/admin/contact-requests/' . $first, ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json'], 'body' => '{}']);

        self::assertSame(204, $response->getStatusCode());
        self::assertNull($files->path($firstFile), 'The file is gone with its request.');
        self::assertSame(0, (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM contact_attachment WHERE id = ?', [$firstFile]));
        self::assertNotNull($files->path($secondFile), 'Another request keeps its file.');
        self::assertSame(1, $this->rowsIn('contact_attachment'));
    }

    public function testWhenAttachmentsAreOffTheUploadIs404AndNoTokenIsAcceptedOrClaimed(): void
    {
        $off = new ContactAttachmentPolicy(['enabled' => false, 'max_files' => 3, 'max_bytes' => 65536, 'types' => ['pdf']]);
        $this->client();
        $container = self::getContainer();

        // The upload step answers 404 before it reads the body: the use case is never reached (it is not even constructed).
        $unreachable = new \ReflectionClass(ReceiveContactAttachment::class)->newInstanceWithoutConstructor();
        $request = Request::create('/api/contact/attachments', 'POST');

        try {
            new ContactAttachmentProcessor($off, $unreachable)->process(null, new \ApiPlatform\Metadata\Post(), [], ['request' => $request]);
            self::fail('A disabled build-out must answer 404.');
        } catch (NotFoundHttpException) {
        }

        // The submission refuses any token as the one `attachments` violation and stores nothing.
        $submit = new SubmitContactRequest(
            $container->get(AntiSpamInterface::class),
            $container->get(\App\Core\Contact\Application\ContactRequests::class),
            $container->get(Transaction::class),
            $container->get('event.bus'),
            $container->get(SiteBrandReader::class),
            $container->get(ClientKey::class),
            $container->get(Clock::class),
            $container->get('app.limiter_lock_factory'),
            new ContactSubmissionContent([], $off, $container->get(ContactAttachments::class), $container->get(ContactAttachmentOwner::class)),
            $container->get(ContactAttachments::class),
            $container->get(ContactAttachmentOwner::class),
            $container->get(\App\Core\Contact\Application\ContactStoreFailures::class),
            new \Psr\Log\NullLogger(),
        );

        try {
            $submit(Submission::fromPayload('contact', '127.0.0.1', $this->payload($this->token(), ['attachments' => ['0123456789abcdef0123456789abcdef']])));
            self::fail('A disabled build-out must refuse the token.');
        } catch (Rejected $rejected) {
            self::assertSame(Rejection::Validation, $rejected->reason);
            self::assertSame([['field' => 'attachments', 'code' => 'invalid']], $rejected->violations);
        }
        self::assertSame(0, $this->rowsIn('contact_request'));
    }

    /** #3012: the page takes the answer of every action, so a file that is missing there is gone from the screen. */
    public function testEveryAnswerAboutARequestNamesItsFiles(): void
    {
        [$contact, $file] = $this->requestWithFile('Offer.pdf', '% every-answer');
        $admin = $this->staffClient(Profile::Admin);
        $admin->disableReboot();
        $path = '/api/admin/contact-requests/' . $contact;
        $assignee = $admin->request('GET', '/api/admin/contact-staff')->toArray()['items'][0]['id'];
        $files = $admin->request('GET', $path)->toArray()['attachments'];
        self::assertSame([$file], array_column($files, 'id'));

        foreach ([['PATCH', '', ['status' => 'read']], ['PATCH', '', ['status' => 'done']], ['PATCH', '/assignment', ['assigneeId' => $assignee]], ['PATCH', '/assignment', ['assigneeId' => null]], ['POST', '/spam', null], ['POST', '/trash', null], ['POST', '/restore', null]] as [$method, $action, $body]) {
            $response = $admin->request($method, $path . $action, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => json_encode($body ?? new \stdClass(), \JSON_THROW_ON_ERROR)]);
            self::assertSame(200, $response->getStatusCode(), $method . $action . ' ' . $response->getContent(false));
            self::assertSame($files, $response->toArray()['attachments'], $method . $action);
        }
        self::assertArrayNotHasKey('attachments', $admin->request('GET', '/api/admin/contact-requests')->toArray()['items'][0], 'The list says nothing about files.');

        foreach ([['PATCH', ''], ['PATCH', '/assignment'], ['POST', '/spam'], ['POST', '/trash']] as [$method, $action]) {
            $denied = $this->staffClient(Profile::Editorial)->request($method, $path . $action, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => '{"status":"read","assigneeId":null}']);
            self::assertSame(403, $denied->getStatusCode());
            self::assertStringNotContainsString('Offer', $denied->getContent(false));
        }
    }

    public function testOffModuleAllowsPrivacyDownloadsOnlyAndStillBlocksUploads(): void
    {
        [$contact, $file] = $this->requestWithFile('Privacy.pdf', '% privacy-file-canary');
        $admin = $this->staffClient(Profile::Admin);
        $admin->disableReboot();
        self::getContainer()->get(\App\Core\Shared\Application\ModuleStates::class)->save('contact', false);
        $url = '/api/admin/contact-requests/' . $contact . '/attachments/' . $file;
        $download = $admin->request('GET', $url);
        self::assertSame(200, $download->getStatusCode());
        self::assertSame($this->pdf('% privacy-file-canary'), $admin->getKernelBrowser()->getInternalResponse()->getContent());
        self::assertStringContainsString('no-store', $download->getHeaders()['cache-control'][0]);
        self::assertSame(200, $admin->request('HEAD', $url)->getStatusCode());
        self::assertSame(404, $this->upload($admin, $this->pdf(), 'Blocked.pdf')->getStatusCode());
        self::assertSame(1, $this->rowsIn('contact_attachment'), 'A gated upload creates no attachment.');

        self::signInAs($admin, self::staff('contact-file-off@example.invalid', profiles: [Profile::Contact]));

        foreach (['GET', 'HEAD'] as $method) {
            $denied = $admin->request($method, $url);
            self::assertSame(403, $denied->getStatusCode());
            self::assertStringNotContainsString('privacy-file-canary', $denied->getContent(false));
        }
        self::assertNotNull(self::getContainer()->get(ContactAttachmentFiles::class)->path($file), 'Denied reads preserve the stored file.');
    }

    /** @return array{string, string} the ID of a stored request and of its one attachment */
    private function requestWithFile(string $name, string $inside): array
    {
        $client = $this->client();
        $upload = $this->upload($client, $this->pdf($inside), $name, self::forge(self::now() - 60 - \strlen($inside), self::now() - 60 - \strlen($inside)))->toArray();
        $token = self::forge(self::now() - 60 - \strlen($inside), self::now() - 60 - \strlen($inside));
        self::assertSame(202, $this->post($client, $this->payload($token, ['name' => 'Canary ' . $name, 'message' => 'canary-attachment-message ' . $name . ' with enough text', 'attachments' => [$upload['token']]]))->getStatusCode());
        $request = $this->connection()->fetchOne('SELECT id FROM contact_request WHERE name = ?', ['Canary ' . $name]);
        $file = $this->connection()->fetchOne('SELECT id FROM contact_attachment WHERE contact_id = ?', [$request]);

        return [(string) $request, (string) $file];
    }

    private function staffClient(Profile $profile): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        self::signInAs($client, self::staff(bin2hex(random_bytes(6)) . '@example.invalid', profiles: [$profile]));

        return $client;
    }

    /**
     * @param array<string, mixed>|null $fields the form token (default: the test's session) and the honeypot
     */
    private function upload(Client $client, string $content, string $name, ?array $fields = null): ResponseInterface
    {
        $path = $this->scratch . '/' . bin2hex(random_bytes(4));
        file_put_contents($path, $content);

        return $client->request('POST', '/api/contact/attachments', [
            'headers' => ['Accept' => 'application/json', 'Origin' => self::ORIGIN, 'Content-Type' => 'multipart/form-data', 'X-Requested-With' => 'XMLHttpRequest'],
            'extra'   => ['parameters' => $fields ?? $this->token(), 'files' => ['file' => new UploadedFile($path, $name, 'application/pdf', test: true)]],
        ]);
    }

    /** A valid PDF of at least `$size` bytes (the exact size when given). */
    private function pdf(int|string $sizeOrInside = ''): string
    {
        if (\is_string($sizeOrInside)) {
            return DocumentCheckTest::pdf($sizeOrInside);
        }
        $pdf = DocumentCheckTest::pdf();
        $padding = $sizeOrInside - \strlen($pdf);

        return DocumentCheckTest::pdf('%' . str_repeat('x', max(0, $padding - 2)) . "\n");
    }

    /** @return array{string, int} the problem `code` and the status */
    private function problem(ResponseInterface $response): array
    {
        return [$response->toArray(false)['code'] ?? '', $response->getStatusCode()];
    }
}
