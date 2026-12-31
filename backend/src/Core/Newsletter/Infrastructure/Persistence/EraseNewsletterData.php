<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\Persistence;

use App\Core\Newsletter\Application\ManageSubscribers;
use App\Core\Shared\Application\ModuleDataEraser;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;

final readonly class EraseNewsletterData implements ModuleDataEraser
{
    public function __construct(private Connection $db, private ManageSubscribers $subscribers)
    {
    }

    public function erase(string $module, string $type, string $key): bool
    {
        if (ModuleRegistry::NEWSLETTER !== $module || !\in_array($type, ['subscribers', 'consents', 'recipients'], true)) {
            return false;
        }

        if ('subscribers' === $type) {
            $this->subscribers->eraseSelected($key);
        } else {
            $table = 'consents' === $type ? 'newsletter_consent' : 'newsletter_campaign_recipient';
            $this->db->delete($table, ['id' => $key], ['id' => ParameterType::STRING]);
        }

        return true;
    }
}
