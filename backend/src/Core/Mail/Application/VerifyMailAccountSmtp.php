<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Domain\StaleMailAccountVersion;

final readonly class VerifyMailAccountSmtp
{
    public function __construct(private MailAccounts $accounts, private MailCredentialVault $vault, private SmtpConnectionVerifier $verifier, private MailRoutePolicy $routePolicy)
    {
    }

    /** @return array{account:array<string,mixed>,verified:bool,activated:bool,stages:list<array{name:string,status:string}>,errorCode:?string} */
    public function verify(int $version): array
    {
        $account = $this->accounts->current();

        if (!$account instanceof MailAccount || $account->version() !== $version) {
            throw new MailAccountVersionConflict('The mail account changed; reload before verifying.');
        }
        $smtp = $account->smtpConfiguration();

        if ('' === $smtp['host'] || ('' !== $smtp['username'] && null === $smtp['password'])) {
            return $this->result($account, false, 'invalid_configuration', []);
        }

        if (!$this->routePolicy->admitsSmtpVerification($smtp)) {
            return $this->result($account, false, 'test_endpoint_unavailable', []);
        }
        $password = '';

        if (null !== $smtp['password']) {
            try {
                $password = $this->vault->open($smtp['password']);
            } catch (\Throwable) {
                return $this->result($account, false, 'credentials_unavailable', []);
            }
        }
        $probe = $this->verifier->verify($smtp['host'], $smtp['port'], $smtp['encryption'], $smtp['username'], $password);

        if (null !== $probe['errorCode']) {
            return $this->result($account, false, $probe['errorCode'], $probe['stages']);
        }

        try {
            $account->verifySmtpAtVersion($version, $account->smtpFingerprint());
            $this->accounts->save($account);
        } catch (MailAccountVersionConflict|StaleMailAccountVersion) {
            throw new MailAccountVersionConflict('The mail account changed during verification.');
        }

        return $this->result($account, true, null, $probe['stages']);
    }

    /** @param list<array{name:string,status:string}> $stages
     * @return array{account:array<string,mixed>,verified:bool,activated:bool,stages:list<array{name:string,status:string}>,errorCode:?string}
     */
    private function result(MailAccount $account, bool $verified, ?string $errorCode, array $stages): array
    {
        $view = $account->view();
        $view['runtime'] = ['mode' => $this->routePolicy->mode, 'route' => $this->routePolicy->route($account)];

        return ['account' => $view, 'verified' => $verified, 'activated' => $view['smtp']['activated'], 'stages' => $stages, 'errorCode' => $errorCode];
    }
}
