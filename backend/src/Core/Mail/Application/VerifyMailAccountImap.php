<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Mail\Domain\MailAccount;
use App\Core\Shared\Application\Clock;
use Psr\Log\LoggerInterface;
use Psr\Log\NullLogger;

final readonly class VerifyMailAccountImap
{
    public function __construct(private MailAccounts $accounts, private SentMailbox $mailbox, private MailRoutePolicy $routePolicy, private Clock $clock, private LoggerInterface $logger = new NullLogger())
    {
    }

    /** @return array{account:array<string,mixed>,verified:bool,folders:list<string>,detectedSent:?string,canAppend:?bool,errorCode:?string,missing:list<string>} */
    public function verify(int $version): array
    {
        $account = $this->accounts->current();

        if (!$account instanceof MailAccount || $account->version() !== $version) {
            throw new MailAccountVersionConflict('The mail account changed; reload before verifying.');
        }
        $config = $account->imapConfiguration();

        if ('starttls' === $config['encryption']) {
            return $this->result($account, false, [], null, MailServerNotReached::STARTTLS_UNSUPPORTED);
        }

        if ('' === $config['host'] || '' === $config['username'] || null === $config['password']) {
            return $this->result($account, false, [], null, 'invalid_configuration');
        }

        try {
            $folders = $this->mailbox->verify($account);
        } catch (\Throwable $exception) {
            // The operator sees only the fixed code; the log gets the class and a redacted message, never a host, user or password.
            $this->logger->warning('IMAP verification failed', ['exceptionClass' => $exception::class, 'reason' => $this->redact($exception->getMessage(), $config)] + ($exception instanceof MailServerNotReached && [] !== $exception->missing ? ['missing' => implode(', ', $exception->missing)] : []));

            return $this->result($account, false, [], null, $exception instanceof MailServerNotReached ? $exception->reason : 'imap_unavailable', missing: $exception instanceof MailServerNotReached ? $exception->missing : []);
        }
        $folder = '' !== $account->sentFolder() ? $account->sentFolder() : $folders->detectedSent;

        if (null === $folder || !\in_array($folder, $folders->folders, true)) {
            return $this->result($account, false, $folders->folders, $folders->detectedSent, 'sent_folder_unavailable');
        }

        if ($account->version() !== $version) {
            throw new MailAccountVersionConflict('The mail account changed during verification.');
        }
        $account->updatePolicy($version, $account->replyMode(), $account->copyMode(), $folder, $account->paused(), $account->signature(), $this->clock->now(), 'system:imap-verification');
        $account->markVerified('imap');
        $this->accounts->save($account);

        return $this->result($account, true, $folders->folders, $folder, null, $folders->canAppend);
    }

    /**
     * Removes the configured host, the whole username and its local part from a message. The stored password is only
     * ciphertext here and the transport already reports fixed texts; this is a second line of defence for the log.
     *
     * @param array<string,mixed> $config
     */
    private function redact(string $message, array $config): string
    {
        $username = (string) $config['username'];
        $secrets = [(string) $config['host'], $username, explode('@', $username)[0], (string) $config['password']];
        usort($secrets, static fn (string $a, string $b): int => \strlen($b) <=> \strlen($a));

        foreach ($secrets as $secret) {
            if ('' !== $secret) {
                $message = str_replace($secret, '[redacted]', $message);
            }
        }

        return mb_substr(MailErrorText::withoutAddresses($message), 0, 200);
    }

    /**
     * @param list<string> $folders
     * @param list<string> $missing
     *
     * @return array{account:array<string,mixed>,verified:bool,folders:list<string>,detectedSent:?string,canAppend:?bool,errorCode:?string,missing:list<string>}
     */
    private function result(MailAccount $account, bool $verified, array $folders, ?string $detected, ?string $error, ?bool $canAppend = null, array $missing = []): array
    {
        $view = $account->view();
        $view['runtime'] = ['mode' => $this->routePolicy->mode, 'route' => $this->routePolicy->route($account)];

        return ['account' => $view, 'verified' => $verified, 'folders' => $folders, 'detectedSent' => $detected, 'canAppend' => $canAppend, 'errorCode' => $error, 'missing' => $missing];
    }
}
