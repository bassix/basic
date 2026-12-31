<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;

/** The settings row that competing processes read, written on a connection of its own outside the test transaction (the caller deletes it afterwards). */
trait CommittedSettings
{
    private function commitSettings(Connection $shared, int $intakePerHour, bool $notifyOperator = true, bool $confirmation = false, bool $accountHeaderLink = true): void
    {
        if ($confirmation || !$notifyOperator) {
            foreach (['confirmation' => $confirmation, 'notifyOperator' => $notifyOperator] as $key => $value) {
                $shared->insert('module_settings', ['module' => 'contact', 'setting_key' => $key, 'setting_value' => $value, 'version' => 1, 'updated_at' => '2031-03-04 09:00:00'], ['setting_value' => \Doctrine\DBAL\Types\Types::JSON]);
            }
        }
        $shared->insert('settings', [
            'id'                         => 1,
            'site_name'                  => 'Parallel',
            'default_locale'             => 'en',
            'locales'                    => '["en"]',
            'timezone'                   => 'UTC',
            'legal_terms'                => false,
            'legal_show_template_notice' => true,
            'legal_retention_days'       => 30,
            'contact_confirmation'       => $confirmation,
            'contact_notify_operator'    => $notifyOperator,
            'contact_retention_days'     => 365,
            'antispam_challenge'         => 'off',
            'antispam_spam_words'        => '[]',
            'budget_intake_per_hour'     => $intakePerHour,
            'budget_queue_max'           => 250,
            'budget_mails_per_hour'      => 25,
            'account_header_link'        => $accountHeaderLink,
        ], ['legal_terms' => ParameterType::BOOLEAN, 'legal_show_template_notice' => ParameterType::BOOLEAN, 'contact_confirmation' => ParameterType::BOOLEAN, 'contact_notify_operator' => ParameterType::BOOLEAN, 'account_header_link' => ParameterType::BOOLEAN]);
    }
}
