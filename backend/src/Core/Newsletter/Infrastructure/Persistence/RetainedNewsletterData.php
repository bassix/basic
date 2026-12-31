<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\Persistence;

use App\Core\Shared\Application\RetainedModuleData;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\DBAL\Connection;

/** Retained records, including trash, require disclosure even while the feature is off. */
final readonly class RetainedNewsletterData implements RetainedModuleData
{
    public function __construct(private Connection $db)
    {
    }

    public function existsFor(string $module): bool
    {
        return ModuleRegistry::NEWSLETTER === $module && (false !== $this->db->fetchOne('SELECT 1 FROM newsletter_subscriber LIMIT 1')
            || false !== $this->db->fetchOne('SELECT 1 FROM newsletter_consent LIMIT 1')
            || false !== $this->db->fetchOne('SELECT 1 FROM newsletter_campaign_recipient LIMIT 1'));
    }

    public function counts(): array
    {
        return [
            'subscribers' => (int) $this->db->fetchOne('SELECT COUNT(*) FROM newsletter_subscriber'),
            'consents'    => (int) $this->db->fetchOne('SELECT COUNT(*) FROM newsletter_consent'),
            'recipients'  => (int) $this->db->fetchOne('SELECT COUNT(*) FROM newsletter_campaign_recipient'),
        ];
    }

    public function targets(): iterable
    {
        foreach ($this->db->iterateColumn('SELECT id FROM newsletter_subscriber') as $id) {
            yield 'subscribers' => (string) $id;
        }

        foreach ($this->db->iterateColumn('SELECT id FROM newsletter_consent') as $id) {
            yield 'consents' => (string) $id;
        }

        foreach ($this->db->iterateColumn('SELECT id FROM newsletter_campaign_recipient') as $id) {
            yield 'recipients' => (string) $id;
        }
    }
}
