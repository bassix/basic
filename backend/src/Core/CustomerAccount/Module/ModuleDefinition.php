<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Module;

use App\Core\CustomerAccount\Application\CustomerResetRequested;
use App\Core\CustomerAccount\Infrastructure\Persistence\EraseRegistrations;
use App\Core\CustomerAccount\Infrastructure\Persistence\RetainedRegistrations;
use App\Core\CustomerAccount\Infrastructure\Scheduler\ExpireRegistrationsTask;
use App\Core\Shared\Module\Disclosure;
use App\Core\Shared\Module\ModuleProvider;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Shared\Module\PrivacySection;
use App\Core\Shared\Module\StarterModule;

/**
 * The customer area (plan 31, section 9): accounts of customers with their own sign-in under `/api/customer`. Not
 * available by default; a host makes it available with `APP_MODULES_AVAILABLE` until the switch (#2515).
 */
final class ModuleDefinition implements ModuleProvider
{
    public static function customerAccount(): StarterModule
    {
        return new StarterModule(
            context: 'CustomerAccount',
            kind: 'optional',
            // No staff profile holds an action of this module; a customer account holds AccountActions::ALL. The
            // `account.*` actions of today's customers stay with Accounts until the switch (#2515): listing them here
            // would withdraw them while this module is off.
            actions: [],
            grants: [],
            routes: ['/api/customer', '/api/admin/customer-registrations'],
            requires: [ModuleRegistry::CUSTOMERS, ModuleRegistry::EMAIL],
            // Staff still see and delete what registrants left behind while the area is off (plan 31, section 6.3).
            // With Customers off these answer 404 as well, which their handlers check.
            exempt: [
                ['pattern' => '~^/api/admin/customer-registrations$~D', 'methods' => ['GET']],
                ['pattern' => '~^/api/admin/customer-registrations/[0-9a-fA-F-]{36}$~D', 'methods' => ['DELETE']],
            ],
            messages: [CustomerResetRequested::class],
            privacy: Disclosure::Section,
            // Registrations nobody confirmed are personal data of this module, also with every switch off. Its accounts
            // are not: they go with their customers.
            probes: [RetainedRegistrations::class],
            erasers: [EraseRegistrations::class],
            deletionLabels: ['Customer area', 'Kundenbereich', 'Espace client', 'Área de clientes', 'Area clienti', 'Klantomgeving', 'Strefa klienta'],
            id: ModuleRegistry::CUSTOMER_ACCOUNT,
            position: 11,
            // The section on customer accounts describes the registration too; it stays while either module needs it.
            privacySection: new PrivacySection(ModuleRegistry::CUSTOMERS),
            actionPrefixes: ['customeraccount.'],
            retentionTasks: [ExpireRegistrationsTask::class],
            // The area is being built and nobody may switch it on yet, so the Modules page does not name it as
            // "not included". An installation that makes it available lists it like every other module. The switch
            // (#2515) removes this line.
            announced: false,
        );
    }

    public function module(): StarterModule
    {
        return self::customerAccount();
    }
}
