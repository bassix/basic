<?php

declare(strict_types=1);

namespace App\Core\Mail\Domain;

use App\Core\Shared\Domain\ComposedText;

/** The installation's single outgoing account. Credentials are ciphertext only. */
class MailAccount
{
    /** @var list<array{field: string, at: string, actor: string}> */
    private array $journal = [];

    /** New accounts start at one; persistence advances the optimistic version after writes. */
    private int $version = 1;
    private string $replyMode = 'allowed';
    private string $copyMode = 'none';
    private string $sentFolder = '';
    private bool $paused = false;

    /** @var array<string,string> */
    private array $signature = [];

    private function __construct(
        public readonly string $id,
        private string $label,
        private string $fromName,
        private string $smtpHost,
        private int $smtpPort,
        private string $smtpEncryption,
        private string $smtpUsername,
        private ?string $smtpPassword,
        private bool $smtpVerified,
        private bool $smtpActivated,
        private ?string $smtpVerifiedFingerprint,
        private string $imapHost,
        private int $imapPort,
        private string $imapEncryption,
        private string $imapUsername,
        private ?string $imapPassword,
        private bool $imapVerified,
    ) {
    }

    /**
     * @param array{host:string,port:int,encryption:string,username:string,password:?string} $smtp
     * @param array{host:string,port:int,encryption:string,username:string,password:?string} $imap
     */
    public static function create(string $label, string $fromName, array $smtp, array $imap, \DateTimeImmutable $at, string $actor): self
    {
        $account = new self('active', ComposedText::bounded($label, 100), ComposedText::bounded($fromName, 200), $smtp['host'], $smtp['port'], $smtp['encryption'], $smtp['username'], $smtp['password'], false, false, null, $imap['host'], $imap['port'], $imap['encryption'], $imap['username'], $imap['password'], false);
        $account->record(['label', 'fromName', 'smtp.host', 'smtp.port', 'smtp.encryption', 'smtp.username', 'imap.host', 'imap.port', 'imap.encryption', 'imap.username'], $at, $actor);

        if (null !== $smtp['password']) {
            $account->record(['smtp.password'], $at, $actor);
        }

        if (null !== $imap['password']) {
            $account->record(['imap.password'], $at, $actor);
        }

        return $account;
    }

    /**
     * @param array{host:string,port:int,encryption:string,username:string,password:?string} $smtp
     * @param array{host:string,port:int,encryption:string,username:string,password:?string} $imap
     */
    public function update(int $expectedVersion, string $label, string $fromName, array $smtp, array $imap, \DateTimeImmutable $at, string $actor): void
    {
        if ($expectedVersion !== $this->version) {
            throw new StaleMailAccountVersion('The mail account changed; reload before saving.');
        }
        $changed = [];

        $label = ComposedText::bounded($label, 100);
        $fromName = ComposedText::bounded($fromName, 200);

        foreach (['label' => [$this->label, $label], 'fromName' => [$this->fromName, $fromName], 'smtp.host' => [$this->smtpHost, $smtp['host']], 'smtp.port' => [$this->smtpPort, $smtp['port']], 'smtp.encryption' => [$this->smtpEncryption, $smtp['encryption']], 'smtp.username' => [$this->smtpUsername, $smtp['username']], 'imap.host' => [$this->imapHost, $imap['host']], 'imap.port' => [$this->imapPort, $imap['port']], 'imap.encryption' => [$this->imapEncryption, $imap['encryption']], 'imap.username' => [$this->imapUsername, $imap['username']]] as $field => [$old, $new]) {
            if ($old !== $new) {
                $changed[] = $field;
            }
        }

        if (null !== $smtp['password'] && ('' === $smtp['password'] ? null : $smtp['password']) !== $this->smtpPassword) {
            $changed[] = 'smtp.password';
        }

        if (null !== $imap['password'] && ('' === $imap['password'] ? null : $imap['password']) !== $this->imapPassword) {
            $changed[] = 'imap.password';
        }
        $smtpChanged = [] !== array_intersect($changed, ['smtp.host', 'smtp.port', 'smtp.encryption', 'smtp.username', 'smtp.password']);
        $imapChanged = [] !== array_intersect($changed, ['imap.host', 'imap.port', 'imap.encryption', 'imap.username', 'imap.password']);
        $this->label = $label;
        $this->fromName = $fromName;
        $this->smtpHost = $smtp['host'];
        $this->smtpPort = $smtp['port'];
        $this->smtpEncryption = $smtp['encryption'];
        $this->smtpUsername = $smtp['username'];
        $this->imapHost = $imap['host'];
        $this->imapPort = $imap['port'];
        $this->imapEncryption = $imap['encryption'];
        $this->imapUsername = $imap['username'];

        if (null !== $smtp['password']) {
            $this->smtpPassword = '' === $smtp['password'] ? null : $smtp['password'];
        }

        if (null !== $imap['password']) {
            $this->imapPassword = '' === $imap['password'] ? null : $imap['password'];
        }

        if ($smtpChanged) {
            $this->smtpVerified = false;
            $this->smtpVerifiedFingerprint = null;
        }

        if ($imapChanged) {
            $this->imapVerified = false;
        }

        if ([] !== $changed) {
            $this->record($changed, $at, $actor);
        }
    }

    public function markSmtpVerified(string $fingerprint): void
    {
        $this->smtpVerified = true;
        $this->smtpActivated = true;
        $this->smtpVerifiedFingerprint = $fingerprint;
    }

    /** @param array<string,string> $signature */
    public function updatePolicy(int $expectedVersion, string $replyMode, string $copyMode, string $sentFolder, bool $paused, array $signature, \DateTimeImmutable $at, string $actor): void
    {
        if ($expectedVersion !== $this->version) {
            throw new StaleMailAccountVersion('The mail account changed; reload before saving.');
        }

        if (!\in_array($replyMode, ['allowed', 'closed'], true) || !\in_array($copyMode, ['none', 'provider', 'imap'], true) || mb_strlen($sentFolder) > 255 || 1 === preg_match('/[\r\n\x00]/', $sentFolder)) {
            throw new \InvalidArgumentException('Invalid mail account policy.');
        }

        foreach ($signature as $locale => $value) {
            if (!\in_array($locale, ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'], true) || mb_strlen($value) > 2000) {
                throw new \InvalidArgumentException('Invalid mail signature.');
            }
        }
        $changed = [];

        foreach (['replyMode' => [$this->replyMode, $replyMode], 'copyMode' => [$this->copyMode, $copyMode], 'sentFolder' => [$this->sentFolder, $sentFolder], 'paused' => [$this->paused, $paused], 'signature' => [$this->signature, $signature]] as $field => [$old, $new]) {
            if ($old !== $new) {
                $changed[] = $field;
            }
        }
        $this->replyMode = $replyMode;
        $this->copyMode = $copyMode;
        $this->sentFolder = $sentFolder;
        $this->paused = $paused;
        $this->signature = $signature;

        if ([] !== $changed) {
            $this->record($changed, $at, $actor);
        }
    }

    public function copyMode(): string
    {
        return $this->copyMode;
    }
    public function sentFolder(): string
    {
        return $this->sentFolder;
    }
    public function imapVerified(): bool
    {
        // The IMAP library cannot open a STARTTLS mailbox (#2663).
        return $this->imapVerified && 'starttls' !== $this->imapEncryption;
    }
    public function paused(): bool
    {
        return $this->paused;
    }
    public function replyMode(): string
    {
        return $this->replyMode;
    }

    /** @return array<string,string> */
    public function signature(): array
    {
        return $this->signature;
    }

    /** @return array{host:string,port:int,encryption:string,username:string,password:?string} */
    public function imapConfiguration(): array
    {
        return ['host' => $this->imapHost, 'port' => $this->imapPort, 'encryption' => $this->imapEncryption, 'username' => $this->imapUsername, 'password' => $this->imapPassword];
    }

    /** Password-free mailbox identity pinned when a new mail is queued. */
    public function imapFingerprint(): string
    {
        return hash('sha256', json_encode([$this->imapHost, $this->imapPort, $this->imapEncryption, $this->imapUsername, $this->sentFolder], JSON_THROW_ON_ERROR));
    }

    public function verifySmtpAtVersion(int $expectedVersion, string $fingerprint): void
    {
        if ($expectedVersion !== $this->version || !hash_equals($this->smtpFingerprint(), $fingerprint)) {
            throw new StaleMailAccountVersion('The SMTP account changed during verification.');
        }
        $this->markSmtpVerified($fingerprint);
    }

    /** @return array{host:string,port:int,encryption:string,username:string,password:?string} */
    public function smtpConfiguration(): array
    {
        return ['host' => $this->smtpHost, 'port' => $this->smtpPort, 'encryption' => $this->smtpEncryption, 'username' => $this->smtpUsername, 'password' => $this->smtpPassword];
    }

    public function smtpFingerprint(): string
    {
        $smtp = $this->smtpConfiguration();
        unset($smtp['password']);

        return hash('sha256', json_encode($smtp, JSON_THROW_ON_ERROR));
    }

    public function smtpReady(): bool
    {
        return $this->smtpActivated && $this->smtpVerified && null !== $this->smtpVerifiedFingerprint && hash_equals($this->smtpVerifiedFingerprint, $this->smtpFingerprint());
    }

    public function smtpActivated(): bool
    {
        return $this->smtpActivated;
    }

    public function version(): int
    {
        return $this->version;
    }

    public function markVerified(string $protocol): void
    {
        match ($protocol) {
            'smtp'  => $this->smtpVerified = true,
            'imap'  => $this->imapVerified = true,
            default => throw new \InvalidArgumentException('Unknown protocol.'),
        };

        if ('smtp' === $protocol) {
            $this->smtpVerifiedFingerprint = $this->smtpFingerprint();
        }
    }

    public function smtpFingerprintIsCurrent(): bool
    {
        return null !== $this->smtpVerifiedFingerprint && hash_equals($this->smtpVerifiedFingerprint, $this->smtpFingerprint());
    }

    /** @return array{id:string,version:int,label:string,fromName:string,replyMode:string,copyMode:string,sentFolder:string,paused:bool,signature:array<string,string>,smtp:array{host:string,port:int,encryption:string,username:string,hasPassword:bool,verified:bool,activated:bool},imap:array{host:string,port:int,encryption:string,username:string,hasPassword:bool,verified:bool}} */
    public function view(): array
    {
        return ['id'    => $this->id, 'version' => $this->version, 'label' => $this->label, 'fromName' => $this->fromName,
            'replyMode' => $this->replyMode, 'copyMode' => $this->copyMode, 'sentFolder' => $this->sentFolder, 'paused' => $this->paused, 'signature' => $this->signature,
            'smtp'      => ['host' => $this->smtpHost, 'port' => $this->smtpPort, 'encryption' => $this->smtpEncryption, 'username' => $this->smtpUsername, 'hasPassword' => null !== $this->smtpPassword, 'verified' => $this->smtpVerified, 'activated' => $this->smtpActivated],
            'imap'      => ['host' => $this->imapHost, 'port' => $this->imapPort, 'encryption' => $this->imapEncryption, 'username' => $this->imapUsername, 'hasPassword' => null !== $this->imapPassword, 'verified' => $this->imapVerified()]];
    }

    /** @return array{smtp:?string,imap:?string} */
    public function ciphertexts(): array
    {
        return ['smtp' => $this->smtpPassword, 'imap' => $this->imapPassword];
    }

    public function rotateCiphertexts(?string $smtp, ?string $imap, \DateTimeImmutable $at): void
    {
        $changed = [];

        if ($smtp !== $this->smtpPassword) {
            $this->smtpPassword = $smtp;
            $changed[] = 'smtp.password';
        }

        if ($imap !== $this->imapPassword) {
            $this->imapPassword = $imap;
            $changed[] = 'imap.password';
        }

        if ([] !== $changed) {
            $this->record($changed, $at, 'system:secrets-rotation');
        }
    }

    /** @return list<array{field: string, at: string, actor: string}> */
    public function journal(): array
    {
        return $this->journal;
    }

    /** @param list<string> $fields */
    private function record(array $fields, \DateTimeImmutable $at, string $actor): void
    {
        foreach ($fields as $field) {
            $this->journal[] = ['field' => $field, 'at' => $at->format(DATE_ATOM), 'actor' => mb_substr($actor, 0, 128)];
        }
    }
}
