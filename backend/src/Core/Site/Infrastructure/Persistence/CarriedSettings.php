<?php

declare(strict_types=1);

namespace App\Core\Site\Infrastructure\Persistence;

use App\Core\Shared\Application\Records\CarriedRecords;
use App\Core\Shared\Application\Records\RecordNames;
use App\Core\Shared\Application\Records\RecordReferences;
use App\Core\Shared\Application\Records\RecordTable;
use Doctrine\DBAL\Connection;

/** Settings and the operator record of the live site win over the content set. Legal texts written in the admin area exist only here, with their history. */
final readonly class CarriedSettings implements CarriedRecords
{
    public function __construct(private Connection $db)
    {
    }

    public function tables(): array
    {
        return [
            new RecordTable('Settings', 'settings', 'id:int site_name:nfc default_locale locales:json timezone theme_primary theme_secondary theme_tertiary font_preset legal_terms:bool legal_show_template_notice:bool legal_retention_days:int contact_confirmation:bool contact_notify_operator:bool contact_retention_days:int antispam_challenge antispam_spam_words:json budget_intake_per_hour:int budget_queue_max:int budget_mails_per_hour:int account_header_link:bool comments_default_open:bool comments_customers_only:bool comments_notify_operator:bool cookie_notice_enabled:bool cookie_notice_texts:json cookie_notice_version:int registration remember_days:int usage_enabled:bool usage_retention_days:int usage_respect_signals:bool default_share_image', replaces: [['id']], adapt: $this->settings(...), leaves: ['home_page_id' => 'the home page comes from the content set', 'blog_view' => 'the value lives in module_settings (blog, view); v4.0.0 drops the column']),
            new RecordTable('Settings', 'operators', 'id:int legal_name:nfc trade_name:nfc legal_form offering owner:json representatives:json contact_person:json responsible_person:json street house_number address_suffix postal_code city region country_code public_email public_phone mobile whatsapp fax website contact_recipients:json system_recipients:json moderation_recipients:json from_address bounce_address public_reply_address register_court register_number vat_id economic_id supervisory_authority professional_info dpo_name:nfc dpo_email responsible_address hosting_provider hosting_country developer_company:nfc developer_street developer_postal_code developer_city developer_country_code developer_phone developer_email developer_url', replaces: [['id']], adapt: $this->people(...)),
            new RecordTable('Legal texts', 'legal_revision', 'id kind locale version:int state live:int title:nfc body lock_version:int base_version:int author_id created_at:time updated_at:time published_at:time'),
        ];
    }

    /**
     * @param array<string, bool|int|string|null> $row
     *
     * @return array<string, bool|int|string|null>
     */
    private function people(array $row): array
    {
        foreach (['owner', 'representatives', 'contact_person', 'responsible_person'] as $field) {
            if (\is_string($row[$field])) {
                $row[$field] = RecordNames::compose($row[$field], 'name');
            }
        }

        return $row;
    }

    /**
     * @param array<string, bool|int|string|null> $row
     *
     * @return array<string, bool|int|string|null>
     */
    private function settings(array $row, RecordReferences $references): array
    {
        $current = $this->db->fetchAssociative('SELECT home_page_id, default_share_image FROM settings WHERE id = ?', [$row['id']]);
        $current = false === $current ? ['home_page_id' => null, 'default_share_image' => null] : $current;
        $picture = $row['default_share_image'];

        if (null !== $picture && null === $references->get(RecordReferences::MEDIA_KEY, (string) $picture)) {
            $references->note('The picture for shared links is not in the content set', (string) $picture);
            $row['default_share_image'] = $current['default_share_image'];
        }

        return $row + ['home_page_id' => $current['home_page_id']];
    }
}
