<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Module;

use App\Core\Identity\Domain\Profile;
use App\Core\Newsletter\Infrastructure\ContentSet\NewsletterSection;
use App\Core\Newsletter\Infrastructure\Persistence\EraseNewsletterData;
use App\Core\Newsletter\Infrastructure\Persistence\EraseNewsletterMailData;
use App\Core\Newsletter\Infrastructure\Persistence\RetainedNewsletterData;
use App\Core\Newsletter\Infrastructure\Persistence\RetainedNewsletterMailData;
use App\Core\Newsletter\Infrastructure\Scheduler\PlanCampaignSendingTask;
use App\Core\Newsletter\Infrastructure\Scheduler\SendWaitingConfirmationsTask;
use App\Core\Newsletter\Infrastructure\Scheduler\TrashPendingSubscribersTask;
use App\Core\Shared\Module\Disclosure;
use App\Core\Shared\Module\ModuleProvider;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Shared\Module\PrivacySection;
use App\Core\Shared\Module\StarterModule;

final class ModuleDefinition implements ModuleProvider
{
    public const string SETTINGS_READ = 'mail.accounts.read';

    private const array NEWSLETTER = ['newsletter.subscribers.read', 'newsletter.subscribers.write', 'newsletter.import', 'newsletter.import.confirmed', 'newsletter.export', 'newsletter.erase'];

    private const array NEWSLETTER_CAMPAIGNS = ['newsletter.campaigns.read', 'newsletter.campaigns.write'];

    private const array NEWSLETTER_SEND = ['newsletter.campaigns.send'];

    public static function newsletter(): StarterModule
    {
        return new StarterModule(
            context: 'Newsletter',
            kind: 'optional',
            actions: [self::NEWSLETTER, self::NEWSLETTER_CAMPAIGNS, self::NEWSLETTER_SEND],
            grants: [
                Profile::Admin->value     => [...self::NEWSLETTER, ...self::NEWSLETTER_CAMPAIGNS, ...self::NEWSLETTER_SEND],
                Profile::Editorial->value => self::NEWSLETTER_CAMPAIGNS,
            ],
            routes: ['/api/newsletter', '/api/admin/newsletter', '/api/admin/mail/newsletter-hold', '/newsletter'],
            requires: [ModuleRegistry::EMAIL],
            exempt: [
                ['pattern' => '~^/newsletter/unsubscribe/[^/]+$~D', 'methods' => ['GET', 'HEAD', 'POST']],
                ['pattern' => '~^/api/newsletter/(?:unsubscribe|preferences(?:/read)?|confirm)$~D', 'methods' => ['POST']],
                ['pattern' => '~^/api/admin/newsletter/subscribers$~D', 'methods' => ['GET']],
                ['pattern' => '~^/api/admin/newsletter/subscribers/[0-9a-fA-F-]{36}(?:/export)?$~D', 'methods' => ['GET']],
                ['pattern' => '~^/api/admin/newsletter/subscribers/[0-9a-fA-F-]{36}$~D', 'methods' => ['DELETE']],
                ['pattern' => '~^/api/admin/newsletter/subscribers/[0-9a-fA-F-]{36}/(?:trash|restore)$~D', 'methods' => ['POST']],
            ],
            alwaysActions: ['newsletter.subscribers.read', 'newsletter.subscribers.write', 'newsletter.export', 'newsletter.erase'],
            alwaysActionsRequires: 'newsletter.erase',
            schedulerTasks: [
                SendWaitingConfirmationsTask::class,
                PlanCampaignSendingTask::class,
            ],
            mailKinds: [
                21 => 'newsletter_confirm',
                22 => 'newsletter',
            ],
            privacy: Disclosure::Section,
            probes: [RetainedNewsletterData::class, RetainedNewsletterMailData::class],
            erasers: [EraseNewsletterData::class, EraseNewsletterMailData::class],
            deletionLabels: ['Newsletter', 'Boletín', 'Nieuwsbrief'],
            liveSettingsRead: self::SETTINGS_READ,
            id: ModuleRegistry::NEWSLETTER,
            position: 9,
            privacySection: new PrivacySection(ModuleRegistry::NEWSLETTER),
            actionPrefixes: ['newsletter.'],
            public: 1,
            contentSetSection: NewsletterSection::class,
            retentionTasks: [TrashPendingSubscribersTask::class],
        );
    }

    public function module(): StarterModule
    {
        return self::newsletter();
    }
}
