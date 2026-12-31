<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Mail\Application\BulkMailHolds;
use App\Core\Mail\Application\MailSendingGate;
use App\Core\Shared\Application\LiveModuleSettings;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;

#[AutoconfigureTag('app.live_module_settings', ['module' => ModuleRegistry::NEWSLETTER])]
final readonly class NewsletterSettings implements LiveModuleSettings
{
    public function __construct(private MailSendingGate $gate, private BulkMailHolds $holds, private NewsletterHolds $newsletter, private PreferenceCentre $centre, private Security $security)
    {
    }

    public function read(): array
    {
        return [
            'blockedReason' => $this->gate->blockedReason(),
            'recoveryHeld'  => $this->newsletter->recoveryHeld(),
            'held'          => $this->holds->isHeld(),
            'hasPublicList' => $this->security->isGranted('newsletter.subscribers.read') ? [] !== $this->centre->publicLists() : null,
            ...$this->newsletter->lastRecoveryDecision(),
        ];
    }
}
