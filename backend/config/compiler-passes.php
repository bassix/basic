<?php

declare(strict_types=1);

use App\Core\Contact\Infrastructure\DependencyInjection\ContactAttachmentTypesPass;
use App\Core\Identity\Infrastructure\Security\ApiTargetPathPass;
use App\Core\Insights\Infrastructure\DependencyInjection\DeprecatedInsightsParameterPass;
use App\Core\Shared\Infrastructure\Config\StorageRootPass;
use App\Core\Site\Infrastructure\ProjectPrivacyPass;
use Symfony\Component\DependencyInjection\ContainerBuilder;

return static function (ContainerBuilder $container): void {
    $container->addCompilerPass(new ContactAttachmentTypesPass());
    $container->addCompilerPass(new ApiTargetPathPass());
    $container->addCompilerPass(new DeprecatedInsightsParameterPass());
    $container->addCompilerPass(new StorageRootPass());
    $container->addCompilerPass(new ProjectPrivacyPass());
};
