<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Domain\StaleMailAccountVersion;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\LocalizedValues;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Domain\ComposedText;

final readonly class AdministerMailAccount
{
    public function __construct(private MailAccounts $accounts, private MailCredentialVault $vault, private Clock $clock, private MailRoutePolicy $routePolicy, private MailSendingGate $sendingGate, private LocalizedValues $localized, private Transaction $transaction)
    {
    }

    /** @return array{id:string,version:int,label:string,fromName:string,replyMode:string,copyMode:string,sentFolder:string,paused:bool,signature:array<string,string>,smtp:array<string,mixed>,imap:array<string,mixed>,runtime:array{mode:string,route:string,newsletterBlockedReason:?string}} */
    public function read(bool $includePasswords = false): array
    {
        $account = $this->accounts->current();

        $view = $this->withRuntime($account instanceof MailAccount ? $account->view() : ['id' => 'active', 'version' => 0, 'label' => 'Primary mailbox', 'fromName' => '', 'replyMode' => 'allowed', 'copyMode' => 'none', 'sentFolder' => '', 'paused' => false, 'signature' => [], 'smtp' => ['host' => '', 'port' => 587, 'encryption' => 'starttls', 'username' => '', 'hasPassword' => false, 'verified' => false, 'activated' => false], 'imap' => ['host' => '', 'port' => 993, 'encryption' => 'tls', 'username' => '', 'hasPassword' => false, 'verified' => false]], $account);

        if ($includePasswords && $account instanceof MailAccount) {
            foreach ($account->ciphertexts() as $protocol => $sealed) {
                if (null !== $sealed) {
                    try {
                        $view[$protocol]['password'] = $this->vault->open($sealed);
                    } catch (\InvalidArgumentException) {
                        // A restored account may need a replacement. Never return the box or the vault error.
                        $view[$protocol]['password'] = null;
                    }
                }
            }
        }

        return $view;
    }

    /**
     * @param array<string,mixed> $input
     *
     * @return array{id:string,version:int,label:string,fromName:string,replyMode:string,copyMode:string,sentFolder:string,paused:bool,signature:array<string,string>,smtp:array<string,mixed>,imap:array<string,mixed>,runtime:array{mode:string,route:string,newsletterBlockedReason:?string}}
     */
    public function replace(array $input, string $actor): array
    {
        return $this->transaction->runWriting(fn (): array => $this->write($input, $actor));
    }

    /**
     * @param array<string,mixed> $input
     *
     * @return array{id:string,version:int,label:string,fromName:string,replyMode:string,copyMode:string,sentFolder:string,paused:bool,signature:array<string,string>,smtp:array<string,mixed>,imap:array<string,mixed>,runtime:array{mode:string,route:string,newsletterBlockedReason:?string}}
     */
    private function write(array $input, string $actor): array
    {
        $value = $this->validate($input);
        $current = $this->accounts->current();

        if (!$current instanceof MailAccount) {
            if (0 !== $value['version']) {
                throw new MailAccountVersionConflict('The mail account changed; reload before saving.');
            }
            $value['smtp']['password'] = null === $value['smtp']['password'] ? null : ('' === $value['smtp']['password'] ? null : $this->vault->seal($value['smtp']['password']));
            $value['imap']['password'] = null === $value['imap']['password'] ? null : ('' === $value['imap']['password'] ? null : $this->vault->seal($value['imap']['password']));
            $current = MailAccount::create($value['label'], $value['fromName'], $value['smtp'], $value['imap'], $this->clock->now(), $actor);
            $current->updatePolicy($current->version(), $value['replyMode'], $value['copyMode'], $value['sentFolder'], $value['paused'], $value['signature'], $this->clock->now(), $actor);
        } else {
            $old = $current->ciphertexts();

            foreach (['smtp', 'imap'] as $protocol) {
                if (null === $value[$protocol]['password']) {
                    $value[$protocol]['password'] = $old[$protocol];
                } elseif ('' === $value[$protocol]['password']) {
                    $value[$protocol]['password'] = '';
                } else {
                    $value[$protocol]['password'] = $this->vault->seal($value[$protocol]['password']);
                }
            }

            try {
                $current->update($value['version'], $value['label'], $value['fromName'], $value['smtp'], $value['imap'], $this->clock->now(), $actor);
                $current->updatePolicy($value['version'], $value['replyMode'], $value['copyMode'], $value['sentFolder'], $value['paused'], $value['signature'], $this->clock->now(), $actor);
            } catch (StaleMailAccountVersion $exception) {
                throw new MailAccountVersionConflict($exception->getMessage(), 0, $exception);
            }
        }
        $this->accounts->save($current);

        return $this->withRuntime($current->view(), $current);
    }

    /**
     * @param array{id:string,version:int,label:string,fromName:string,replyMode:string,copyMode:string,sentFolder:string,paused:bool,signature:array<string,string>,smtp:array<string,mixed>,imap:array<string,mixed>} $view
     *
     * @return array{id:string,version:int,label:string,fromName:string,replyMode:string,copyMode:string,sentFolder:string,paused:bool,signature:array<string,string>,smtp:array<string,mixed>,imap:array<string,mixed>,runtime:array{mode:string,route:string,newsletterBlockedReason:?string}}
     */
    private function withRuntime(array $view, ?MailAccount $account): array
    {
        $view['runtime'] = ['mode' => $this->routePolicy->mode, 'route' => $this->routePolicy->route($account), 'newsletterBlockedReason' => $this->sendingGate->blockedReason()];

        return $view;
    }

    /**
     * @param array<string,mixed> $input
     *
     * @return array{version:int,label:string,fromName:string,replyMode:string,copyMode:string,sentFolder:string,paused:bool,signature:array<string,string>,smtp:array{host:string,port:int,encryption:string,username:string,password:?string},imap:array{host:string,port:int,encryption:string,username:string,password:?string}}
     */
    private function validate(array $input): array
    {
        $keys = ['version', 'label', 'fromName', 'smtp', 'imap', 'replyMode', 'copyMode', 'sentFolder', 'paused', 'signature'];

        if ([] !== array_diff(array_keys($input), $keys) || [] !== array_diff(['version', 'label', 'fromName', 'smtp', 'imap'], array_keys($input))) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        if (!\is_int($input['version']) || $input['version'] < 0) {
            throw $this->invalid('version');
        }

        foreach (['label' => 100, 'fromName' => 200] as $field => $max) {
            if (!\is_string($input[$field]) || !ComposedText::fits($input[$field], $max) || 1 === preg_match('/[\r\n\x00]/', $input[$field])) {
                throw $this->invalid($field);
            }
        }

        if ('' === trim($input['label'])) {
            throw $this->invalid('label', 'required');
        }

        if (!\is_array($input['smtp']) || !\is_array($input['imap'])) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $result = ['version' => $input['version'], 'label' => $input['label'], 'fromName' => $input['fromName']];
        $current = $this->accounts->current();
        $result['replyMode'] = $input['replyMode'] ?? $current?->replyMode() ?? 'allowed';
        $result['copyMode'] = $input['copyMode'] ?? $current?->copyMode() ?? 'none';
        $result['sentFolder'] = $input['sentFolder'] ?? $current?->sentFolder() ?? '';
        $result['paused'] = $input['paused'] ?? $current?->paused() ?? false;
        $result['signature'] = $input['signature'] ?? $current?->signature() ?? [];

        if (!\is_string($result['replyMode']) || !\is_string($result['copyMode']) || !\is_string($result['sentFolder']) || !\is_bool($result['paused']) || !\is_array($result['signature'])) {
            throw $this->invalid('policy');
        }

        $result['signature'] = $this->localized->map($current?->signature() ?? [], $result['signature'], 'signature');

        foreach ($result['signature'] as $locale => $text) {
            if (!\is_string($locale) || !\is_string($text)) {
                throw $this->invalid('signature');
            }
        }

        foreach (['smtp', 'imap'] as $protocol) {
            $data = $input[$protocol];

            if ([] !== array_diff(array_keys($data), ['host', 'port', 'encryption', 'username', 'password']) || [] !== array_diff(['host', 'port', 'encryption', 'username'], array_keys($data))) {
                throw new Rejected(Rejection::InvalidRequest);
            }
            $host = $data['host'];
            $username = $data['username'];
            $password = $data['password'] ?? null;

            if (!\is_string($host) || \strlen($host) > 253 || ('' !== $host && false === filter_var($host, FILTER_VALIDATE_IP) && 1 !== preg_match('/^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)(?:\.(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?))*$/D', $host))) {
                throw $this->invalid($protocol . '.host');
            }

            if (!\is_int($data['port']) || $data['port'] < 1 || $data['port'] > 65535) {
                throw $this->invalid($protocol . '.port');
            }

            if (!\in_array($data['encryption'], ['none', 'starttls', 'tls'], true)) {
                throw $this->invalid($protocol . '.encryption');
            }

            if ('imap' === $protocol && 'starttls' === $data['encryption'] && (!$current instanceof MailAccount || 'starttls' !== $current->imapConfiguration()['encryption'])) {
                throw $this->invalid('imap.encryption', 'unsupported');
            }

            if (!\is_string($username) || \strlen($username) > 254 || 1 === preg_match('/[\r\n\x00]/', $username)) {
                throw $this->invalid($protocol . '.username');
            }

            if (null !== $password && (!\is_string($password) || \strlen($password) > 4096 || str_contains($password, "\0"))) {
                throw $this->invalid($protocol . '.password');
            }
            $result[$protocol] = ['host' => $host, 'port' => $data['port'], 'encryption' => $data['encryption'], 'username' => $username, 'password' => $password];
        }

        if ('' === $result['smtp']['host']) {
            throw $this->invalid('smtp.host', 'required');
        }

        return $result;
    }
    private function invalid(string $field, string $code = 'invalid'): Rejected
    {
        return new Rejected(Rejection::Validation, violations: [['field' => $field, 'code' => $code]]);
    }
}
