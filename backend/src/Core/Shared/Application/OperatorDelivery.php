<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use Symfony\Component\DependencyInjection\Attribute\Autowire;

final readonly class OperatorDelivery
{
    private bool $production;

    public function __construct(
        #[Autowire('%kernel.environment%')]
        string $environment = 'test',
        #[Autowire('%env(default:app.mail_runtime_default:DOCKER_MODE)%')]
        string $mode = 'prod',
    ) {
        $this->production = 'prod' === $environment && 'prod' === strtolower(trim($mode));
    }

    /** @return list<NotificationRequest> */
    public function missing(string $occasion, string $recordId, string $role, BrandingSnapshot $branding): array
    {
        return $this->production ? [new NotificationRequest($occasion, $recordId, $role, MissingOperatorRecipient::Missing, $branding->defaultLocale, $branding)] : [];
    }

    public function failure(string $role, string $address): ?string
    {
        if (!\in_array($role, ['operator', 'system'], true)) {
            return null;
        }

        if ('' === $address) {
            return 'operator_recipient_missing';
        }

        if (!$this->production) {
            return null;
        }
        $check = new MailAddressCheck();
        $check->inspect($role, [$address]);

        return [] === $check->reserved ? null : 'operator_recipient_reserved';
    }
}
