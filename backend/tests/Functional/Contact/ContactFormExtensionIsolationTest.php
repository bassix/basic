<?php

declare(strict_types=1);

namespace App\Tests\Functional\Contact;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Tests\Support\ContactAcknowledgementKernel;
use App\Tests\Support\ContactRequests;
use App\Tests\Support\RecordingContactRequestHandler;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\HttpKernel\KernelInterface;

/**
 * The starter contract of the contact form holds while a form extension is registered (#1047): the contact kernel registers
 * one, exactly like a build-out does, and the starter fields, the answers and the OpenAPI properties stay what the starter
 * tests assert on the plain kernel.
 */
final class ContactFormExtensionIsolationTest extends ApiTestCase
{
    use ContactRequests;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    #[\Override]
    protected function tearDown(): void
    {
        RecordingContactRequestHandler::$received = [];
        parent::tearDown();
    }

    public function testTheStarterFieldsAndAnswersAreUnchangedWhileAnExtensionIsRegistered(): void
    {
        $client = $this->client();

        $response = $this->post($client, $this->payload($this->token(), ['subject' => ' Question ', 'locale' => 'de', 'extra' => ['starter_undeclared_key' => 'dropped']]));

        self::assertResponseStatusCodeSame(202);
        self::assertSame(['status' => 'accepted'], $response->toArray());
        $row = $this->rows()[0];
        self::assertSame([self::CLIENT_NAME, self::CLIENT_EMAIL, 'Question', self::CLIENT_MESSAGE, 'de', 'new'], [$row['name'], $row['email'], $row['subject'], $row['message'], $row['locale'], $row['status']]);
        self::assertSame([], json_decode((string) $row['extra'], true), 'An undeclared key is dropped although an extension is registered.');

        $response = $this->post($client, $this->payload($this->token(), ['email' => 'not-an-address', 'consent' => false]));
        self::assertResponseStatusCodeSame(422);
        self::assertSame([['field' => 'email', 'code' => 'invalid'], ['field' => 'consent', 'code' => 'required']], $response->toArray(false)['violations'], 'Core violations keep their order and codes; extension violations come after them.');
    }

    public function testTheStarterSchemaPropertiesStayAndTheExtensionFieldsAreDocumented(): void
    {
        $kernel = self::bootKernel();
        $command = new CommandTester(new Application($kernel)->find('api:openapi:export'));
        self::assertSame(0, $command->execute([]));
        $schema = json_decode($command->getDisplay(), true, 512, \JSON_THROW_ON_ERROR)['components']['schemas']['ContactRequest'];

        self::assertSame(['name', 'email', 'subject', 'message', 'consent', 'locale', 'hp', 'ts0', 'ts', 'nonce', 'sig', 'extra', 'challenge', 'attachments'], array_keys($schema['properties']));
        self::assertSame(['name', 'email', 'message', 'ts0', 'ts', 'nonce', 'sig'], $schema['required']);
        self::assertSame('boolean', $schema['properties']['consent']['type']);
        self::assertStringContainsString('ignored otherwise', $schema['properties']['consent']['description']);
        self::assertArrayHasKey('probe_company', $schema['properties']['extra']['properties']);
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContactAcknowledgementKernel(requireAcknowledgement: true, withProbeExtension: true);
    }
}
