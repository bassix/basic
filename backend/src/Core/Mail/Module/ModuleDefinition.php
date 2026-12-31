<?php

declare(strict_types=1);

namespace App\Core\Mail\Module;

use App\Core\Identity\Domain\Profile;
use App\Core\Mail\Application\ArchiveMailIntent;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Infrastructure\Messenger\FailedMailErrors;
use App\Core\Mail\Infrastructure\Scheduler\ForgetBlockedAddresses;
use App\Core\Mail\Infrastructure\Scheduler\ReadBounceReportsTask;
use App\Core\Mail\Infrastructure\Scheduler\RetainMailRecords;
use App\Core\Mail\Infrastructure\Scheduler\ScheduledMailContentErasures;
use App\Core\Shared\Module\ModuleProvider;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Shared\Module\StarterModule;

final class ModuleDefinition implements ModuleProvider
{
    private const array MAIL_ACCOUNTS = ['mail.accounts.read', 'mail.accounts.write'];

    private const array OUTBOX = ['mail.outbox.read'];

    private const array OUTBOX_ADMIN = ['mail.outbox.manage', 'mail.status.read.editorial', 'mail.status.read.service'];

    public static function email(): StarterModule
    {
        return new StarterModule(
            context: 'Mail',
            kind: 'platform',
            actions: [self::MAIL_ACCOUNTS, self::OUTBOX, self::OUTBOX_ADMIN],
            grants: [
                Profile::Admin->value     => [...self::MAIL_ACCOUNTS, ...self::OUTBOX, ...self::OUTBOX_ADMIN],
                Profile::Editorial->value => [...self::OUTBOX, 'mail.status.read.editorial'],
                Profile::Contact->value   => [...self::OUTBOX, 'mail.status.read.service'],
            ],
            routes: [],
            messages: [
                SendMailIntent::class,
                ArchiveMailIntent::class,
            ],
            schedulerTasks: [
                ReadBounceReportsTask::class,
                ScheduledMailContentErasures::class,
                RetainMailRecords::class,
                FailedMailErrors::class,
                ForgetBlockedAddresses::class,
            ],
            mailKinds: [
                3 => 'mail-account-test',
                5 => 'system-notice',
            ],
            retainedMail: ['mail-account-test', 'system-notice'],
            id: ModuleRegistry::EMAIL,
            position: 2,
            actionPrefixes: ['mail.'],
        );
    }

    public function module(): StarterModule
    {
        return self::email();
    }
}
