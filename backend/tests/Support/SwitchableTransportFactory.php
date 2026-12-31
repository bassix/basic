<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Mail\Application\AccountAwareMailTransportFactory;
use App\Core\Mail\Application\MailTransportFactory;
use App\Core\Mail\Domain\MailIntent;
use Symfony\Component\Mailer\Transport\TransportInterface;

/**
 * The transport factory of the test container (services.yaml, when@test): a test that drives the real worker
 * (messenger:consume, messenger:failed:retry, the bus) scripts the SMTP server with `use()`; without an override the
 * configured transport (null://null in tests) answers. Handlers built by hand get a factory without an inner one.
 */
final class SwitchableTransportFactory implements AccountAwareMailTransportFactory
{
    private ?TransportInterface $override = null;

    public function __construct(private readonly ?MailTransportFactory $inner = null)
    {
    }

    public function use(?TransportInterface $transport): void
    {
        $this->override = $transport;
    }

    public function transport(): TransportInterface
    {
        return $this->override ?? $this->inner?->transport() ?? throw new \LogicException('No transport was given to the test factory.');
    }

    public function transportFor(MailIntent $intent): TransportInterface
    {
        return $this->override ?? ($this->inner instanceof AccountAwareMailTransportFactory ? $this->inner->transportFor($intent) : $this->transport());
    }
}
