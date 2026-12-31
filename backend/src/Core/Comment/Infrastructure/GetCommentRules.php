<?php

declare(strict_types=1);

namespace App\Core\Comment\Infrastructure;

use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleSettings;
use App\Core\Shared\Application\SiteSetup;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Application\CommentRules;
use App\Core\Site\Application\CommentRulesReader;

final readonly class GetCommentRules implements CommentRulesReader
{
    public function __construct(private ModuleSettings $settings, private ModuleGate $modules, private SiteSetup $setup)
    {
    }

    public function __invoke(): ?CommentRules
    {
        if (!$this->setup->hasSettings()) {
            return null;
        }
        $settings = $this->settings->read(ModuleRegistry::COMMENTS);

        return new CommentRules(
            $settings['defaultOpen'],
            true === $settings['customersOnly'] && $this->modules->isActive(ModuleRegistry::CUSTOMERS),
            $settings['notifyOperator'],
        );
    }
}
