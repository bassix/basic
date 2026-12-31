<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Comment\Infrastructure\CommentNotices;
use App\Core\Contact\Infrastructure\AssignmentNotices;
use App\Core\CustomerAccount\Application\EmailChangeMailGuard;
use App\Core\CustomerAccount\Application\PasswordLinkMailGuard;
use App\Core\CustomerAccount\Application\ReactivationMailGuard;
use App\Core\CustomerAccount\Application\RegistrationMailGuard;
use App\Core\Identity\Application\InvitationMailGuard;
use App\Core\Identity\Application\PasswordResetMailGuard;
use App\Core\Identity\Application\ResetMailErasures;
use App\Core\Identity\Application\StaffReactivationMailGuard;
use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailSnapshotStore;
use App\Core\Mail\Application\MailSuppressions;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Budget\MailBudget;
use App\Core\Mail\Infrastructure\Messenger\SendMailIntentHandler;
use App\Core\Mail\Infrastructure\Mime\MailMessageBuilder;
use App\Core\Mail\Infrastructure\Persistence\DoctrineMailIntents;
use App\Core\Mail\Infrastructure\Persistence\MailEventRecorder;
use App\Core\Newsletter\Application\CampaignMailGuard;
use App\Core\Newsletter\Application\NewsletterConfirmMailGuard;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Application\NotificationGuard;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Site\Domain\Settings;
use Doctrine\Common\EventManager;
use Doctrine\ORM\EntityManager;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Log\LoggerInterface;
use Symfony\Bundle\FrameworkBundle\Test\TestContainer;
use Symfony\Component\DependencyInjection\Container;
use Symfony\Component\EventDispatcher\EventDispatcherInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Mailer\Transport\TransportInterface;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\Messenger\Stamp\ReceivedStamp;
use Symfony\Component\Messenger\Stamp\SentToFailureTransportStamp;

/**
 * Builds the worker's handler from the test container with the pieces a test controls: the SMTP server
 * (RecordingTransport), the clock, the worker name and the limiter store of the mail budget.
 */
final class MailWorker
{
    public const string RECORD_ID = '019a0000-0000-7000-8000-000000000001';

    /** `$ownEntityManager` gives the handler its own unit of work on the shared connection, like a second worker process has. */
    /** `$locks` replaces the budget lock factory (a broken store for the fail-closed test). */
    public static function handler(Container $container, TransportInterface $transport, string $workerId = 'worker-a', ?Clock $clock = null, bool $ownEntityManager = false, ?LockFactory $locks = null, ?MailSnapshotStore $snapshotsOverride = null, ?MailMessageBuilder $builderOverride = null, ?LoggerInterface $loggerOverride = null, ?\App\Core\Shared\Application\OperatorDelivery $delivery = null): SendMailIntentHandler
    {
        $container = self::test($container);
        $intents = $container->get(MailIntents::class);
        \assert($intents instanceof MailIntents);
        $accounts = $container->get(MailAccounts::class);
        \assert($accounts instanceof MailAccounts);

        if ($ownEntityManager || $locks instanceof LockFactory) {
            $em = $container->get(EntityManagerInterface::class);
            \assert($em instanceof EntityManagerInterface);
            $events = $em->getEventManager();
            \assert($events instanceof EventManager);
            $defaultLocks = $container->get('app.limiter_lock_factory');
            \assert($defaultLocks instanceof LockFactory);
            $testBus = $container->get(MessageBusInterface::class);
            \assert($testBus instanceof MessageBusInterface);
            $recorder = $container->get(MailEventRecorder::class);
            \assert($recorder instanceof MailEventRecorder);
            $intents = new DoctrineMailIntents($ownEntityManager ? new EntityManager($em->getConnection(), $em->getConfiguration(), $events) : $em, $testBus, $recorder, $container->get(\App\Core\Mail\Application\BulkMailPolicy::class), $locks ?? $defaultLocks);
        }
        $builder = $builderOverride ?? $container->get(MailMessageBuilder::class);
        \assert($builder instanceof MailMessageBuilder);
        $snapshots = $snapshotsOverride ?? $container->get(MailSnapshotStore::class);
        \assert($snapshots instanceof MailSnapshotStore);
        $budget = $container->get(MailBudget::class);
        \assert($budget instanceof MailBudget);
        $bus = $container->get(MessageBusInterface::class);
        \assert($bus instanceof MessageBusInterface);
        $mail = $container->get(MailConfiguration::class);
        \assert($mail instanceof MailConfiguration);
        $logger = $loggerOverride ?? $container->get(LoggerInterface::class);
        \assert($logger instanceof LoggerInterface);
        $clock ??= $container->get(Clock::class);
        \assert($clock instanceof Clock);

        $transports = new SwitchableTransportFactory();
        $transports->use($transport);
        $events = $container->get(EventDispatcherInterface::class);
        \assert($events instanceof EventDispatcherInterface);

        return new SendMailIntentHandler(
            $intents,
            $container->get(\App\Core\Mail\Application\BulkMailPolicy::class),
            $accounts,
            $builder,
            $snapshots,
            $budget,
            $transports,
            $events,
            $bus,
            $clock,
            $mail,
            $logger,
            $container->get(MailSuppressions::class),
            self::guards($container),
            [$container->get(CampaignMailGuard::class)],
            $workerId,
            [$container->get(ResetMailErasures::class)],
            $delivery ?? new \App\Core\Shared\Application\OperatorDelivery(),
        );
    }

    /**
     * Delivers the message the way messenger:failed:retry does: through the bus with the failure-transport stamp, so the
     * middleware restarts a failed intent and the container's handler sends through SwitchableTransport.
     */
    public static function retryFromFailed(Container $container, SendMailIntent $message, TransportInterface $server, bool $fromFailureTransport = true): void
    {
        $container = self::test($container);
        $switch = $container->get(SwitchableTransportFactory::class);
        \assert($switch instanceof SwitchableTransportFactory);
        $switch->use($server);
        $bus = $container->get(MessageBusInterface::class);
        \assert($bus instanceof MessageBusInterface);
        $stamps = $fromFailureTransport ? [new ReceivedStamp('async'), new SentToFailureTransportStamp('async')] : [new ReceivedStamp('async')];
        $bus->dispatch(new Envelope($message, $stamps));
    }

    /** Stores (or updates) the site settings the budget reads; `$mailsPerHour` is the budget under test. */
    public static function settings(Container $container, int $mailsPerHour = 25): void
    {
        $container = self::test($container);
        $em = $container->get(EntityManagerInterface::class);
        \assert($em instanceof EntityManagerInterface);
        $settings = $em->find(Settings::class, 1);

        if ($settings instanceof Settings) {
            SettingsEdit::apply($settings, budgetMailsPerHour: $mailsPerHour);
        } else {
            $em->persist(new Settings('Example Site', 'en', ['en', 'de'], 'Europe/Berlin', budgetMailsPerHour: $mailsPerHour));
        }
        $em->flush();
    }

    /**
     * Queues an intent the way DoctrineMailDispatcher stores it and returns its message. `$copy` adds the account's
     * pinned Sent-copy policy (copyMode, sentFolder, imapVerified, imapAccountId, imapAccountVersion, imapFingerprint).
     *
     * @param array<string, string> $fields
     * @param array<string, mixed>  $copy
     */
    public static function queue(Container $container, string $address = 'office@example.com', string $role = 'operator', array $fields = ['name' => 'Ada', 'subject' => 'Hello', 'message' => "Hello\nthere"], ?string $replyTo = 'ada@example.net', string $locale = 'en', string $occasion = 'probe-notice', ?BrandingSnapshot $branding = null, array $copy = []): SendMailIntent
    {
        $container = self::test($container);
        $branding ??= new BrandingSnapshot('Example Site', 'en', ['en', 'de'], '#112233', null, null, 'https://example.com/assets/brand/logo.svg');
        $request = new NotificationRequest($occasion, self::RECORD_ID, $role, $address, $locale, $branding, $fields, $replyTo);
        $clock = $container->get(Clock::class);
        \assert($clock instanceof Clock);
        $intents = $container->get(MailIntents::class);
        \assert($intents instanceof MailIntents);
        $sender = ['from' => 'noreply@example.com', 'bounce' => 'bounce@example.com', 'publicReply' => 'hello@example.com'] + $copy;
        $intent = MailIntent::queue($occasion, self::RECORD_ID, $role, $address, ['request' => $request->toArray(), 'sender' => $sender], $clock->now());
        $intents->add($intent);

        return new SendMailIntent($intent->id);
    }

    public static function intent(Container $container, SendMailIntent $message): MailIntent
    {
        $container = self::test($container);
        $em = $container->get(EntityManagerInterface::class);
        \assert($em instanceof EntityManagerInterface);
        $em->clear();
        $intent = $em->find(MailIntent::class, $message->intentId);
        \assert($intent instanceof MailIntent);

        return $intent;
    }

    /** @return list<NotificationGuard> the guards the container tags `app.notification_guard` */
    private static function guards(Container $container): array
    {
        $guard = self::test($container)->get(InvitationMailGuard::class);
        \assert($guard instanceof NotificationGuard);

        $resetGuard = self::test($container)->get(PasswordResetMailGuard::class);
        \assert($resetGuard instanceof NotificationGuard);

        $newsletterGuard = self::test($container)->get(NewsletterConfirmMailGuard::class);
        \assert($newsletterGuard instanceof NotificationGuard);

        $campaignGuard = self::test($container)->get(CampaignMailGuard::class);
        \assert($campaignGuard instanceof NotificationGuard);

        $commentGuard = self::test($container)->get(CommentNotices::class);
        \assert($commentGuard instanceof NotificationGuard);

        $assignmentGuard = self::test($container)->get(AssignmentNotices::class);
        \assert($assignmentGuard instanceof NotificationGuard);

        $customerChangeGuard = self::test($container)->get(EmailChangeMailGuard::class);
        \assert($customerChangeGuard instanceof NotificationGuard);

        $registrationGuard = self::test($container)->get(RegistrationMailGuard::class);
        \assert($registrationGuard instanceof NotificationGuard);

        $passwordLinkGuard = self::test($container)->get(PasswordLinkMailGuard::class);
        \assert($passwordLinkGuard instanceof NotificationGuard);

        $reactivationGuard = self::test($container)->get(ReactivationMailGuard::class);
        \assert($reactivationGuard instanceof NotificationGuard);

        $staffReactivationGuard = self::test($container)->get(StaffReactivationMailGuard::class);
        \assert($staffReactivationGuard instanceof NotificationGuard);

        return [$guard, $resetGuard, $newsletterGuard, $campaignGuard, $commentGuard, $assignmentGuard, $customerChangeGuard, $registrationGuard, $passwordLinkGuard, $reactivationGuard, $staffReactivationGuard];
    }

    /** KernelTestCase::getContainer() returns the test container, which hands out private services. */
    private static function test(Container $container): TestContainer
    {
        \assert($container instanceof TestContainer);

        return $container;
    }
}
