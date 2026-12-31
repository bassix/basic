<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use App\Core\CustomerAccount\Application\CustomerResetRequested;
use App\Core\Mail\Application\ArchiveMailIntent;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Media\Application\MediaProcessed;
use App\Core\Media\Application\ProcessMedia;
use App\Core\Media\Application\RegenerateImage;
use App\Core\Media\Infrastructure\RegenerationRetryStrategy;
use App\Core\Shared\Application\EraseModuleBatch;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Infrastructure\WorkerTransactionGuard;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Messenger\Bridge\Doctrine\Transport\DoctrineTransport;
use Symfony\Component\Yaml\Yaml;

/**
 * R-31-01 and R-95-51: both Doctrine transports exist with the configured retries, and Messenger redelivers a message
 * only after the worker's claim on a MailIntent has expired (redeliver_timeout above MAIL_CLAIM_TIMEOUT).
 */
#[Group('critical')]
final class MessengerConfigTest extends KernelTestCase
{
    public function testTransportsRetriesAndRedeliveryMatchTheClaimTimeout(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $config = Yaml::parseFile($container->getParameter('kernel.project_dir') . '/config/packages/messenger.yaml');
        self::assertIsArray($config);
        $messenger = $config['framework']['messenger'];
        self::assertSame('failed', $messenger['failure_transport']);
        self::assertSame(3, $messenger['transports']['async']['retry_strategy']['max_retries']);
        self::assertGreaterThan(0, $messenger['transports']['async']['retry_strategy']['delay']);
        self::assertFalse($messenger['transports']['async']['options']['auto_setup']);
        self::assertSame('failed', $messenger['transports']['failed']['options']['queue_name']);
        self::assertSame([
            ProcessMedia::class           => 'media',
            RegenerateImage::class        => 'media',
            MediaProcessed::class         => 'async',
            SendMailIntent::class         => 'async',
            ArchiveMailIntent::class      => 'async',
            EraseModuleBatch::class       => 'async',
            CustomerResetRequested::class => 'async',
        ], $messenger['routing'], 'Only conversion uses the media queue. Processing results, mail jobs, module erasure batches and the password requests of customers use async.');
        self::assertSame(RegenerationRetryStrategy::class, $messenger['transports']['media']['retry_strategy']['service']);

        // A worker hands a received message to the bus that its stamp names, and a sender may name any bus: the media
        // pipeline names `event.bus` for MediaProcessed, which is routed to async. So every bus that is configured can
        // bring a message back from a queue, and the guard is asked of each of them, not of a list in this test.
        $buses = array_keys($messenger['buses']);
        self::assertContains($messenger['default_bus'], $buses);
        self::assertContains('event.bus', $buses, 'The bus that MediaPipeline names for a routed message.');

        foreach ($buses as $bus) {
            self::assertIsString($bus);
            self::assertTrue($container->has($bus), 'The bus ' . $bus . ' of the configuration is a service.');
            self::assertSame(WorkerTransactionGuard::class, $messenger['buses'][$bus]['middleware'][0] ?? null, 'On ' . $bus . ' the guard stands first: after a failed message of a worker the connection counts no transaction (#3082).');
        }

        // The redelivery timeout is one parameter for the transport and for MailConfiguration, which refuses a claim timeout
        // at or above it; the container-built configuration therefore satisfies the invariant by construction.
        $redeliver = $container->getParameter('app.messenger_redeliver_timeout');
        self::assertSame('%app.messenger_redeliver_timeout%', $messenger['transports']['async']['options']['redeliver_timeout']);
        self::assertSame(MailConfiguration::DEFAULT_REDELIVER_TIMEOUT, $redeliver);
        $configuration = $container->get(MailConfiguration::class);
        self::assertSame($redeliver, $configuration->redeliverTimeout);
        self::assertGreaterThan($configuration->claimTimeout, $redeliver);
        self::assertSame(600, $configuration->claimTimeout, 'MAIL_CLAIM_TIMEOUT of backend/.env (the .env.dist default).');

        foreach (['async', 'failed', 'media'] as $name) {
            $transport = $container->get('messenger.transport.' . $name);
            self::assertInstanceOf(DoctrineTransport::class, $transport);
            self::assertSame(0, $transport->getMessageCount(), 'The transport table exists (messenger:setup-transports in tests/bootstrap.php).');
        }
        self::assertTrue($container->has('messenger.transport.scheduler_default'), 'The default schedule is a transport the worker consumes.');
    }
}
