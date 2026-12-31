<?php

declare(strict_types=1);

namespace App\Core\Customers\Module;

use App\Core\Customers\Application\SettingsSchema;
use App\Core\Customers\Infrastructure\ContentSet\CustomerSection;
use App\Core\Customers\Infrastructure\Persistence\EraseCustomerData;
use App\Core\Customers\Infrastructure\Persistence\Person\ErasePeople;
use App\Core\Customers\Infrastructure\Persistence\Person\RetainedPeople;
use App\Core\Customers\Infrastructure\Persistence\RetainedCustomerData;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Module\Disclosure;
use App\Core\Shared\Module\ModuleProvider;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Shared\Module\PrivacySection;
use App\Core\Shared\Module\StarterModule;

final class ModuleDefinition implements ModuleProvider
{
    private const array CUSTOMERS = ['customers.read', 'customers.write', 'customers.invite', 'customers.delete'];

    public static function customers(): StarterModule
    {
        return new StarterModule(
            context: 'Customers',
            kind: 'optional',
            actions: [self::CUSTOMERS],
            grants: [
                Profile::Admin->value => self::CUSTOMERS,
            ],
            routes: ['/api/me/addresses', '/api/account/comments', '/api/admin/customers', '/api/admin/customer-records', '/api/admin/legacy-customers'],
            exempt: [
                ['pattern' => '~^/api/admin/(?:customers|customer-records|legacy-customers)(?:/[0-9a-fA-F-]{36}(?:/export)?)?$~D', 'methods' => ['GET']],
                // One contact person can ask as well, and whoever exports has to see whom to choose (#3050).
                ['pattern' => '~^/api/admin/customer-records/[0-9a-fA-F-]{36}/persons(?:/[0-9a-fA-F-]{36}/export)?$~D', 'methods' => ['GET']],
                ['pattern' => '~^/api/admin/(?:customers|customer-records|legacy-customers)/[0-9a-fA-F-]{36}$~D', 'methods' => ['DELETE']],
                ['pattern' => '~^/api/admin/(?:customers|customer-records|legacy-customers)/[0-9a-fA-F-]{36}/trash$~D', 'methods' => ['POST']],
                ['pattern' => '~^/api/admin/(?:customers|customer-records|legacy-customers)/bulk/(?:trash|delete)$~D', 'methods' => ['POST']],
            ],
            alwaysActions: ['customers.read', 'customers.delete'],
            alwaysActionsRequires: 'customers.delete',
            mailKinds: [
                7  => 'account-confirm',
                8  => 'account-invitation',
                9  => 'account-reactivated',
                13 => 'account-exists',
                15 => 'account-closed',
            ],
            settings: SettingsSchema::FIELDS,
            privacy: Disclosure::Section,
            probes: [RetainedCustomerData::class, RetainedPeople::class],
            erasers: [EraseCustomerData::class, ErasePeople::class],
            deletionLabels: ['Customers', 'Kunden', 'Clients', 'Clientes', 'Clienti', 'Klanten', 'Klienci'],
            accountEntry: ['id' => 'addresses', 'position' => 4, 'label' => 'account.area.nav.addresses', 'page' => 'account/addresses', 'permission' => 'account.access'],
            settingsRead: 'settings.identity.read',
            settingsWrite: 'settings.identity.write',
            settingsPosition: 4,
            id: ModuleRegistry::CUSTOMERS,
            position: 3,
            privacySection: new PrivacySection(ModuleRegistry::CUSTOMERS),
            actionPrefixes: ['customers.'],
            public: 5,
            contentSetSection: CustomerSection::class,
        );
    }

    public function module(): StarterModule
    {
        return self::customers();
    }
}
