<?php

declare(strict_types=1);

namespace App\Core\Identity\Module;

use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Infrastructure\Scheduler\TrashPendingRegistrationsTask;
use App\Core\Shared\Application\EraseModuleBatch;
use App\Core\Shared\Module\ModuleProvider;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Shared\Module\StarterModule;

final class ModuleDefinition implements ModuleProvider
{
    private const array MODULES = ['modules.read', 'modules.write'];

    private const array OWN_ACCOUNT = ['account.access', 'account.export', 'me.read', 'me.update', 'me.password', 'me.email'];

    private const array USERS = ['users.read', 'users.invite', 'users.profiles', 'users.deactivate', 'users.delete', 'users.revoke'];

    private const array SETTINGS = ['settings.identity.read', 'settings.identity.write', 'settings.security.read', 'settings.security.write', 'settings.content.read', 'settings.content.write'];

    private const array ACCOUNT = ['account.close'];

    public static function admin(): StarterModule
    {
        return new StarterModule(
            context: 'Identity',
            kind: 'platform',
            actions: [self::ACCOUNT, self::MODULES, self::OWN_ACCOUNT, self::USERS, self::SETTINGS],
            grants: [
                Profile::Admin->value     => ['admin.access', ...self::MODULES, ...self::OWN_ACCOUNT, ...self::USERS, ...self::SETTINGS],
                Profile::Editorial->value => ['admin.access', ...self::OWN_ACCOUNT],
                Profile::Contact->value   => ['admin.access', ...self::OWN_ACCOUNT],
                Profile::Customer->value  => [...self::OWN_ACCOUNT, ...self::ACCOUNT],
            ],
            routes: ['/api/account', '/api/admin', '/api/me', '/api/login', '/api/logout', '/api/session', '/api/password', '/api/invitations'],
            messages: [EraseModuleBatch::class],
            schedulerTasks: [
                TrashPendingRegistrationsTask::class,
            ],
            mailKinds: [
                6  => 'invitation',
                10 => 'staff-access-granted',
                11 => 'account-email-change',
                12 => 'account-email-changed',
                14 => 'account-exists-staff',
                17 => 'password-reset',
                18 => 'password-reset-notice',
                19 => 'password-changed',
                20 => 'password-reset-requests',
            ],
            id: ModuleRegistry::ADMIN,
            position: 1,
            actionPrefixes: ['admin.', 'account.', 'me.', 'modules.', 'users.', 'settings.'],
        );
    }

    public function module(): StarterModule
    {
        return self::admin();
    }
}
