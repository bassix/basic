<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\Shared\Application\SettingsBody;
use App\Core\Site\Application\AdministerSettings;
use App\Core\Site\Presentation\Api\Resource\SettingsContent;
use App\Core\Site\Presentation\Api\Resource\SettingsDesign;
use App\Core\Site\Presentation\Api\Resource\SettingsFormProtection;
use App\Core\Site\Presentation\Api\Resource\SettingsIdentity;
use App\Core\Site\Presentation\Api\Resource\SettingsLegal;
use App\Core\Site\Presentation\Api\Resource\SettingsSecurity;
use App\Core\Site\Presentation\Api\Resource\SettingsWebsite;
use Psr\Log\LoggerInterface;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/**
 * `GET` and `PUT /api/admin/settings/{identity|security|content}` (R-32-22, R-33-20). The body is read before anything
 * else: over 32 KiB is 413, anything but one JSON object is 400; media type and origin are checked earlier by
 * SameOriginMutationListener, the action of the area by ActionGuard. A stored change is logged without values.
 *
 * @implements ProviderInterface<SettingsWebsite|SettingsDesign|SettingsLegal|SettingsFormProtection|SettingsIdentity|SettingsSecurity|SettingsContent>
 * @implements ProcessorInterface<mixed, SettingsWebsite|SettingsDesign|SettingsLegal|SettingsFormProtection|SettingsIdentity|SettingsSecurity|SettingsContent>
 */
final readonly class SettingsAdminState implements ProviderInterface, ProcessorInterface
{
    private const array AREAS = [SettingsIdentity::class => 'identity', SettingsSecurity::class => 'security', SettingsWebsite::class => 'website', SettingsDesign::class => 'design', SettingsLegal::class => 'legal', SettingsFormProtection::class => 'form-protection', SettingsContent::class => 'content'];

    public function __construct(private AdministerSettings $settings, private Security $security, private LoggerInterface $securityLogger)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): SettingsWebsite|SettingsDesign|SettingsLegal|SettingsFormProtection|SettingsIdentity|SettingsSecurity|SettingsContent
    {
        [$class, $area] = $this->area($operation);

        return new $class(...$this->settings->read($area) ?? throw new NotFoundHttpException());
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): SettingsWebsite|SettingsDesign|SettingsLegal|SettingsFormProtection|SettingsIdentity|SettingsSecurity|SettingsContent
    {
        [$class, $area] = $this->area($operation);
        $stored = $this->settings->replace($area, SettingsBody::read($context), $operation instanceof \ApiPlatform\Metadata\Patch) ?? throw new NotFoundHttpException();
        $this->securityLogger->info('Site settings changed.', ['event' => 'settings_changed', 'result' => 'success', 'area' => $area, 'actorId' => $this->security->getUser()?->getUserIdentifier() ?? 'unknown']);

        return new $class(...$stored);
    }

    /** @return array{0: class-string<SettingsWebsite|SettingsDesign|SettingsLegal|SettingsFormProtection|SettingsIdentity|SettingsSecurity|SettingsContent>, 1: string} */
    private function area(Operation $operation): array
    {
        $class = $operation->getClass();

        return null !== $class && isset(self::AREAS[$class]) ? [$class, self::AREAS[$class]] : throw new \LogicException('Not a settings area.');
    }
}
