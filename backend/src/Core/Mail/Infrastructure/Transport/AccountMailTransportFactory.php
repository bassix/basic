<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Transport;

use App\Core\Mail\Application\AccountAwareMailTransportFactory;
use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailAccountUnavailable;
use App\Core\Mail\Application\MailCredentialVault;
use App\Core\Mail\Application\MailRoutePolicy;
use App\Core\Mail\Domain\MailIntent;
use Psr\Log\NullLogger;
use Symfony\Component\Mailer\Transport\Smtp\EsmtpTransport;
use Symfony\Component\Mailer\Transport\Smtp\Stream\SocketStream;
use Symfony\Component\Mailer\Transport\TransportInterface;
use Symfony\Contracts\EventDispatcher\EventDispatcherInterface;

final readonly class AccountMailTransportFactory implements AccountAwareMailTransportFactory
{
    public function __construct(private DsnMailTransportFactory $legacy, private MailAccounts $accounts, private MailCredentialVault $vault, private EventDispatcherInterface $events, private MailRoutePolicy $routePolicy)
    {
    }

    public function transport(): TransportInterface
    {
        return $this->legacy->transport();
    }

    public function transportFor(MailIntent $intent): TransportInterface
    {
        if (MailRoutePolicy::SINK === $intent->transportRoute) {
            return $this->legacy->sink();
        }

        if (MailRoutePolicy::ENVIRONMENT_BOOTSTRAP === $intent->transportRoute) {
            return MailRoutePolicy::SINK === $this->routePolicy->route(null, $intent->address)
                ? $this->legacy->sink()
                : $this->legacy->transport();
        }

        if (null !== $intent->transportRoute && MailRoutePolicy::ACCOUNT !== $intent->transportRoute) {
            throw new MailAccountUnavailable('route_invalid');
        }

        if (null === $intent->transportAccountId) {
            if (MailRoutePolicy::SINK === $this->routePolicy->route(null, $intent->address)) {
                return $this->legacy->sink();
            }

            if (null !== $intent->transportRoute) {
                throw new MailAccountUnavailable('account_unverified');
            }

            return $this->legacy->transport();
        }

        $account = $this->accounts->current();

        // A queued production intent can be restored into a test stack. Reapply the current
        // environment and recipient allowlist before opening the saved account's credentials.
        if (MailRoutePolicy::SINK === $this->routePolicy->route($account, $intent->address)) {
            return $this->legacy->sink();
        }

        if (!$account instanceof \App\Core\Mail\Domain\MailAccount || $account->id !== $intent->transportAccountId || !$account->smtpReady() || null === $intent->transportFingerprint || !hash_equals($account->smtpFingerprint(), $intent->transportFingerprint)) {
            throw new MailAccountUnavailable('account_unverified');
        }
        $smtp = $account->smtpConfiguration();

        if ('' === $smtp['host']) {
            throw new MailAccountUnavailable('account_unverified');
        }
        $password = null;

        if (null !== $smtp['password']) {
            try {
                $password = $this->vault->open($smtp['password']);
            } catch (\Throwable) {
                throw new MailAccountUnavailable('credentials_unavailable');
            }
        }
        $implicitTls = 'tls' === $smtp['encryption'];
        $transport = new EsmtpTransport($smtp['host'], $smtp['port'], $implicitTls, $this->events, new NullLogger());
        $transport->setAutoTls('starttls' === $smtp['encryption']);
        $transport->setRequireTls('starttls' === $smtp['encryption']);

        if ('' !== $smtp['username']) {
            $transport->setUsername($smtp['username']);
            $transport->setPassword($password ?? '');
        }
        $stream = $transport->getStream();

        if ($stream instanceof SocketStream) {
            $stream->setTimeout(10.0);
        }

        return $transport;
    }
}
