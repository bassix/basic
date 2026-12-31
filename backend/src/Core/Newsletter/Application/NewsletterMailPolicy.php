<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Mail\Application\BulkMailHolds;
use App\Core\Mail\Application\BulkMailPolicy;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Bundle\SecurityBundle\Security;

final readonly class NewsletterMailPolicy implements BulkMailPolicy
{
    public function __construct(private ModuleGate $modules, private Security $security, private BulkMailHolds $holds)
    {
    }

    public function occasion(): string
    {
        return 'newsletter';
    }

    public function active(): bool
    {
        return $this->modules->isActive(ModuleRegistry::NEWSLETTER);
    }

    public function isHeld(): bool
    {
        return $this->holds->isHeld();
    }

    public function historyAccess(): array
    {
        return [
            'address'    => true,
            'subscriber' => $this->security->isGranted('newsletter.subscribers.read'),
            'retry'      => $this->security->isGranted('newsletter.campaigns.send'),
            'module'     => $this->active(),
        ];
    }
}
