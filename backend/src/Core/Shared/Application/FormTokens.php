<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/**
 * Issues and verifies form tokens: `sig = HMAC-SHA256("form|ts0|ts|nonce", APP_SECRET)` as lowercase hex, compared in constant
 * time. Fail closed: only forms in `LIFETIME` exist: `contact`, `comment`, the public sign-up `newsletter` and the sign-in forms
 * `login`, `account-login`, `forgot`, `reset` and
 * `invite`, each valid for 2 hours after `ts` (R-95-11). The purpose is part of the signature, so a token of one form is
 * invalid for every other.
 */
final readonly class FormTokens
{
    public const string CONTACT = 'contact';

    public const string COMMENT = 'comment';

    public const string LOGIN = 'login';

    public const string ACCOUNT_LOGIN = 'account-login';

    public const string REGISTER = 'register';
    public const string CONFIRM = 'confirm';
    public const string EMAIL_CHANGE = 'email-change';
    public const string ACCOUNT_FORGOT = 'account-forgot';
    public const string ACCOUNT_RESET = 'account-reset';

    public const string FORGOT = 'forgot';

    public const string RESET = 'reset';

    public const string INVITE = 'invite';

    public const string NEWSLETTER = 'newsletter';

    /** The issuable purposes in the order the API documents them. */
    public const array FORMS = [
        self::CONTACT,
        self::COMMENT,
        self::LOGIN,
        self::ACCOUNT_LOGIN,
        self::REGISTER,
        self::CONFIRM,
        self::EMAIL_CHANGE,
        self::ACCOUNT_FORGOT,
        self::ACCOUNT_RESET,
        self::FORGOT,
        self::RESET,
        self::INVITE,
        self::NEWSLETTER,
    ];

    private const int TWO_HOURS = 7200;

    private const array LIFETIME = [
        self::REGISTER       => self::TWO_HOURS,
        self::CONFIRM        => self::TWO_HOURS,
        self::EMAIL_CHANGE   => self::TWO_HOURS,
        self::ACCOUNT_FORGOT => self::TWO_HOURS,
        self::ACCOUNT_RESET  => self::TWO_HOURS,
        self::CONTACT        => self::TWO_HOURS,
        self::COMMENT        => self::TWO_HOURS,
        self::LOGIN          => self::TWO_HOURS,
        self::ACCOUNT_LOGIN  => self::TWO_HOURS,
        self::FORGOT         => self::TWO_HOURS,
        self::RESET          => self::TWO_HOURS,
        self::INVITE         => self::TWO_HOURS,
        self::NEWSLETTER     => self::TWO_HOURS,
    ];

    private const int MAX_TS0_AGE = 86400;

    /** Tolerated clock difference between the issuing and the verifying process, in seconds. */
    private const int SKEW = 5;

    public function __construct(private Clock $clock, private NonceSource $nonces, private string $secret)
    {
        if (\strlen($this->secret) < 16) {
            throw new \LogicException('APP_SECRET must be at least 16 characters long.');
        }
    }

    /**
     * @param array<array-key, mixed> $query `form`, optionally the old `ts0`, `ts`, `nonce`, `sig`; any other key is refused
     */
    public function issueFromQuery(array $query): FormToken
    {
        if ([] !== array_diff_key($query, ['form' => 1, 'ts0' => 1, 'ts' => 1, 'nonce' => 1, 'sig' => 1])) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        return $this->issue(\is_string($query['form'] ?? null) ? $query['form'] : '', FormToken::fromQuery($query));
    }

    /** `ts0` is kept only for a valid old signature (an expired `ts` suffices) and a `ts0` of at most 24 h; otherwise a new one begins. */
    public function issue(string $form, ?FormToken $old = null): FormToken
    {
        $this->assertForm($form);
        $now = $this->clock->now()->getTimestamp();
        $ts = $now;
        $nonce = $this->nonces->generate();
        $keep = $old instanceof FormToken && $this->isSigned($form, $old) && $old->ts0 <= $now && $now - $old->ts0 <= self::MAX_TS0_AGE;
        $ts0 = $keep ? $old->ts0 : $ts;

        return new FormToken($ts0, $ts, $nonce, $this->sign($form, $ts0, $ts, $nonce));
    }

    public function verify(string $form, FormToken $token): void
    {
        $this->assertForm($form);
        $now = $this->clock->now()->getTimestamp();
        $issued = $token->ts;

        if (!$this->isSigned($form, $token) || $issued > $now + self::SKEW || $token->ts0 > $issued) {
            throw new Rejected(Rejection::TokenInvalid);
        }

        if ($now - $issued > self::LIFETIME[$form]) {
            throw new Rejected(Rejection::TokenExpired);
        }
    }

    private function assertForm(string $form): void
    {
        if (!isset(self::LIFETIME[$form])) {
            throw new Rejected(Rejection::UnsupportedForm);
        }
    }

    private function isSigned(string $form, FormToken $token): bool
    {
        return hash_equals($this->sign($form, $token->ts0, $token->ts, $token->nonce), $token->sig);
    }

    private function sign(string $form, int $ts0, int $ts, string $nonce): string
    {
        return hash_hmac('sha256', $form . '|' . $ts0 . '|' . $ts . '|' . $nonce, $this->secret);
    }
}
