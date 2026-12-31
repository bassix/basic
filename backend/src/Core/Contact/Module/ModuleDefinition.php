<?php

declare(strict_types=1);

namespace App\Core\Contact\Module;

use App\Core\Contact\Application\ContactRequestReceived;
use App\Core\Contact\Application\SettingsSchema;
use App\Core\Contact\Infrastructure\AssignmentNotices;
use App\Core\Contact\Infrastructure\ContentSet\ContactSection;
use App\Core\Contact\Infrastructure\Persistence\EraseContactData;
use App\Core\Contact\Infrastructure\Persistence\RetainedContactData;
use App\Core\Contact\Infrastructure\Scheduler\ImportContactRepliesTask;
use App\Core\Contact\Infrastructure\Scheduler\PurgeContactAttachments;
use App\Core\Contact\Infrastructure\Scheduler\TrashSpamContactRequests;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Module\Disclosure;
use App\Core\Shared\Module\ModuleProvider;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Shared\Module\StarterModule;

final class ModuleDefinition implements ModuleProvider
{
    private const array CONTACT_SERVICE = ['contact.read', 'contact.status', 'contact.reply'];

    private const array CONTACT_ADMIN = ['contact.delete', 'contact.release'];

    /** Only staff with erasure rights keep access and deletion while the module is off. */
    public static function contact(): StarterModule
    {
        return new StarterModule(
            context: 'Contact',
            kind: 'optional',
            actions: [self::CONTACT_SERVICE, self::CONTACT_ADMIN],
            grants: [
                Profile::Admin->value   => [...self::CONTACT_SERVICE, ...self::CONTACT_ADMIN],
                Profile::Contact->value => self::CONTACT_SERVICE,
            ],
            routes: ['/api/contact', '/api/contact_note_results', '/api/contact_reply_results', '/api/admin/contact-requests', '/api/admin/contact-import-status', '/api/admin/contact-staff', '/contact'],
            requires: [ModuleRegistry::EMAIL],
            exempt: [
                ['pattern' => '~^/api/admin/contact-requests$~D', 'methods' => ['GET']],
                ['pattern' => '~^/api/admin/contact-requests/[0-9a-fA-F-]{36}$~D', 'methods' => ['GET']],
                ['pattern' => '~^/api/admin/contact-requests/[0-9a-fA-F-]{36}/conversation$~D', 'methods' => ['GET']],
                ['pattern' => '~^/api/admin/contact-requests/[0-9a-fA-F-]{36}/attachments/[0-9a-fA-F-]{36}$~D', 'methods' => ['GET', 'HEAD']],
                ['pattern' => '~^/api/admin/contact-requests/[0-9a-fA-F-]{36}$~D', 'methods' => ['DELETE']],
                ['pattern' => '~^/api/admin/contact-requests/[0-9a-fA-F-]{36}/(trash|restore)$~D', 'methods' => ['POST']],
            ],
            alwaysActions: ['contact.read', 'contact.delete'],
            alwaysActionsRequires: 'contact.delete',
            messages: [
                ContactRequestReceived::class,
            ],
            schedulerTasks: [
                ImportContactRepliesTask::class,
            ],
            mailKinds: [
                0  => 'contact-operator',
                1  => 'contact-confirmation',
                2  => 'contact-reply',
                16 => 'contact-assignment',
            ],
            retainedMail: ['contact-operator', 'contact-confirmation', 'contact-reply'],
            settings: SettingsSchema::FIELDS,
            privacy: Disclosure::Policy,
            probes: [RetainedContactData::class],
            erasers: [EraseContactData::class],
            deletionLabels: ['Contact', 'Kontakt', 'Contacto', 'Contatti'],
            settingsRead: 'settings.content.read',
            settingsWrite: 'settings.content.write',
            settingsPosition: 1,
            id: ModuleRegistry::CONTACT,
            position: 4,
            actionPrefixes: ['contact.'],
            public: 3,
            contentSetSection: ContactSection::class,
            retentionTasks: [TrashSpamContactRequests::class, PurgeContactAttachments::class, AssignmentNotices::class],
            statusMail: ['mail.status.read.service' => ['contact-operator', 'contact-confirmation', 'contact-reply']],
        );
    }

    public function module(): StarterModule
    {
        return self::contact();
    }
}
