<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Application\FormToken;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Application\NonceSource;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Infrastructure\SecureNonceSource;
use App\Tests\Support\FixedClock;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class FormTokensTest extends TestCase
{
    private const string SECRET = 'unit-test-secret-0123456789';

    private const string NOW = '2031-03-04 10:00:00';

    public function testAnIssuedTokenIsSignedWithHmacSha256OverFormTs0TsAndNonce(): void
    {
        $token = $this->tokens()->issue('contact');

        self::assertSame($this->now(), $token->ts);
        self::assertSame($token->ts, $token->ts0);
        self::assertSame(hash_hmac('sha256', 'contact|' . $token->ts0 . '|' . $token->ts . '|' . $token->nonce, self::SECRET), $token->sig);
        self::assertMatchesRegularExpression('/^[0-9a-f]{64}$/', $token->sig);
    }

    public function testTwoIssuancesAtTheSameInstantDiffer(): void
    {
        $picks = [str_repeat('1', 32), str_repeat('2', 32)];
        $random = new class($picks) implements NonceSource {
            /** @param list<string> $picks */
            public function __construct(private array $picks)
            {
            }

            public function generate(): string
            {
                return array_shift($this->picks) ?? str_repeat('0', 32);
            }
        };
        $tokens = $this->tokens(self::NOW, $random);
        [$a, $b] = [$tokens->issue('contact'), $tokens->issue('contact')];

        self::assertNotSame($a->sig, $b->sig);
        self::assertNotSame($a->nonce, $b->nonce);
        self::assertSame($a->ts, $b->ts);
        $tokens->verify('contact', $a);
        $tokens->verify('contact', $b);
    }

    public function testARefreshInTheSameSecondWithASmallerNonceStaysValid(): void
    {
        $picks = [str_repeat('9', 32), str_repeat('1', 32)];
        $random = new class($picks) implements NonceSource {
            /** @param list<string> $picks */
            public function __construct(private array $picks)
            {
            }

            public function generate(): string
            {
                return array_shift($this->picks) ?? str_repeat('0', 32);
            }
        };
        $tokens = $this->tokens(self::NOW, $random);
        $first = $tokens->issue('contact');
        $second = $tokens->issue('contact', $first);

        self::assertSame($first->ts0, $second->ts0);
        self::assertSame($second->ts, $second->ts0);
        self::assertGreaterThan($second->nonce, $first->nonce);
        self::assertNotSame($first->nonce, $second->nonce);
        $tokens->verify('contact', $second);
    }

    public function testNonceHas128BitsAndItsSignatureRejectsTampering(): void
    {
        $token = $this->tokens()->issue('contact');
        self::assertMatchesRegularExpression('/^[0-9a-f]{32}$/D', $token->nonce);
        $tampered = new FormToken($token->ts0, $token->ts, ('0' === $token->nonce[0] ? '1' : '0') . substr($token->nonce, 1), $token->sig);
        $this->assertRejected(Rejection::TokenInvalid, fn () => $this->tokens()->verify('contact', $tampered));
    }

    public function testTimeDoesNotInfluenceTheNonce(): void
    {
        $source = new class() implements NonceSource {
            public function generate(): string
            {
                return str_repeat('c', 32);
            }
        };
        $first = $this->tokens(self::NOW, $source)->issue('contact');
        $later = $this->tokens('2032-01-01 00:00:00', $source)->issue('contact');

        self::assertSame(str_repeat('c', 32), $first->nonce);
        self::assertSame($first->nonce, $later->nonce);
        self::assertNotSame($first->ts, $later->ts);
        self::assertNotSame($first->sig, $later->sig);
    }

    public function testTenThousandIssuancesAtOneInstantHaveDistinctNoncesAndSignatures(): void
    {
        $tokens = $this->tokens();
        $nonces = $signatures = [];

        for ($i = 0; $i < 10000; ++$i) {
            $token = $tokens->issue('contact');
            $nonces[] = $token->nonce;
            $signatures[] = $token->sig;
        }

        self::assertCount(10000, array_unique($nonces));
        self::assertCount(10000, array_unique($signatures));
    }

    public function testAFreshTokenIsAccepted(): void
    {
        $tokens = $this->tokens();
        $tokens->verify('contact', $tokens->issue('contact'));

        $this->addToAssertionCount(1);
    }

    public function testAWrongSignatureIsInvalid(): void
    {
        $token = $this->forge('contact', $this->now(), $this->now(), 'another-secret-0123456789');

        $this->assertRejected(Rejection::TokenInvalid, fn () => $this->tokens()->verify('contact', $token));
    }

    public function testATamperedTs0OrTsInvalidatesTheSignature(): void
    {
        $token = $this->forge('contact', $this->now() - 10, $this->now() - 5);

        $this->assertRejected(Rejection::TokenInvalid, fn () => $this->tokens()->verify('contact', new FormToken($token->ts0 + 1, $token->ts, $token->nonce, $token->sig)));
        $this->assertRejected(Rejection::TokenInvalid, fn () => $this->tokens()->verify('contact', new FormToken($token->ts0, $token->ts + 1, $token->nonce, $token->sig)));
    }

    public function testATokenFromTheFutureIsInvalidButASmallSkewIsTolerated(): void
    {
        $this->tokens()->verify('contact', $this->forge('contact', $this->now() + 5, $this->now() + 5));
        $this->assertRejected(Rejection::TokenInvalid, fn () => $this->tokens()->verify('contact', $this->forge('contact', $this->now() + 6, $this->now() + 6)));
    }

    public function testATs0AfterTsIsInvalid(): void
    {
        $this->assertRejected(Rejection::TokenInvalid, fn () => $this->tokens()->verify('contact', $this->forge('contact', $this->now(), $this->now() - 1)));
    }

    public function testATokenSignedForAnotherPurposeIsInvalid(): void
    {
        foreach (['comment', 'login', 'forgot', 'reset', 'invite'] as $form) {
            $token = $this->forge($form, $this->now(), $this->now());
            $this->assertRejected(Rejection::TokenInvalid, fn () => $this->tokens()->verify('contact', $token));
        }
    }

    public function testASignInTokenIsValidOnlyForItsOwnPurpose(): void
    {
        $tokens = $this->tokens();

        foreach (FormTokens::FORMS as $issuedFor) {
            $token = $tokens->issue($issuedFor);
            $tokens->verify($issuedFor, $token);

            foreach (array_diff(FormTokens::FORMS, [$issuedFor]) as $other) {
                $this->assertRejected(Rejection::TokenInvalid, fn () => $tokens->verify($other, $token));
            }
        }

        $this->assertRejected(Rejection::TokenInvalid, fn () => $tokens->verify('invite', $tokens->issue('login')));
        $this->assertRejected(Rejection::TokenInvalid, fn () => $tokens->verify('login', $tokens->issue('invite')));
    }

    /** @param non-empty-string $form */
    #[DataProvider('issuableForms')]
    public function testTheLifetimeIsTwoHours(string $form): void
    {
        $this->tokens()->verify($form, $this->forge($form, $this->now() - 7200, $this->now() - 7200));
        $this->assertRejected(Rejection::TokenExpired, fn () => $this->tokens()->verify($form, $this->forge($form, $this->now() - 7201, $this->now() - 7201)));
        // Expiry runs against ts: a refreshed token of a day-old form stays valid.
        $this->tokens()->verify($form, $this->forge($form, $this->now() - 86000, $this->now() - 60));
    }

    /** @param non-empty-string $form */
    #[DataProvider('issuableForms')]
    public function testARefreshKeepsTs0ForEveryPurpose(string $form): void
    {
        $old = $this->forge($form, $this->now() - 9000, $this->now() - 8000);

        self::assertSame($old->ts0, $this->tokens()->issue($form, $old)->ts0);
    }

    /** @return iterable<string, array{string}> */
    public static function issuableForms(): iterable
    {
        foreach (FormTokens::FORMS as $form) {
            yield $form => [$form];
        }
    }

    #[DataProvider('otherForms')]
    public function testEveryOtherFormIsUnsupportedForIssuingAndVerifying(string $form): void
    {
        $this->assertRejected(Rejection::UnsupportedForm, fn (): FormToken => $this->tokens()->issue($form));
        $this->assertRejected(Rejection::UnsupportedForm, fn () => $this->tokens()->verify($form, $this->forge($form, $this->now(), $this->now())));
    }

    /** @return iterable<string, array{string}> */
    public static function otherForms(): iterable
    {
        $unsupported = ['contact-reveal', '', 'Contact', 'Login', 'contact ', 'login ', 'contact|1', 'login|invite', 'unknown', '../x'];

        foreach ($unsupported as $form) {
            yield 'form "' . $form . '"' => [$form];
        }
    }

    public function testTs0IsKeptForAValidOldSignatureEvenWhenTsIsExpired(): void
    {
        $old = $this->forge('contact', $this->now() - 9000, $this->now() - 8000);
        $new = $this->tokens()->issue('contact', $old);

        self::assertSame($old->ts0, $new->ts0);
        self::assertSame($this->now(), $new->ts);
    }

    public function testTs0OlderThanTwentyFourHoursStartsAgain(): void
    {
        self::assertSame($this->now(), $this->tokens()->issue('contact', $this->forge('contact', $this->now() - 86401, $this->now() - 86400))->ts0);
        self::assertSame($this->now() - 86400, $this->tokens()->issue('contact', $this->forge('contact', $this->now() - 86400, $this->now() - 86400))->ts0);
    }

    public function testTs0IsNotAdoptedForAWrongSignatureOrAnotherPurposeOrTheFuture(): void
    {
        $forged = new FormToken(($this->now() - 100), ($this->now() - 50), str_repeat('7', 32), str_repeat('a', 64));
        $otherPurpose = $this->forge('comment', $this->now() - 100, $this->now() - 50);
        $future = $this->forge('contact', $this->now() + 100, $this->now() + 100);

        foreach ([$forged, $otherPurpose, $future] as $old) {
            self::assertSame($this->now(), $this->tokens()->issue('contact', $old)->ts0);
        }
    }

    public function testASecretShorterThanSixteenCharactersIsRefused(): void
    {
        $this->expectException(\LogicException::class);
        new FormTokens(new FixedClock(), new SecureNonceSource(), 'short');
    }

    public function testIssueFromQueryRefusesUnknownKeysAndPartialTokens(): void
    {
        $this->assertRejected(Rejection::InvalidRequest, fn (): FormToken => $this->tokens()->issueFromQuery(['form' => 'contact', 'extra' => '1']));
        $this->assertRejected(Rejection::TokenInvalid, fn (): FormToken => $this->tokens()->issueFromQuery(['form' => 'contact', 'ts0' => '1000']));
        $this->assertRejected(Rejection::UnsupportedForm, fn (): FormToken => $this->tokens()->issueFromQuery([]));
        $this->assertRejected(Rejection::UnsupportedForm, fn (): FormToken => $this->tokens()->issueFromQuery(['form' => ['contact']]));
    }

    /** @param array<array-key, mixed> $query */
    #[DataProvider('malformedTokens')]
    public function testMalformedTokenIsRefusedStrictly(array $query): void
    {
        $this->assertRejected(Rejection::TokenInvalid, fn (): ?\App\Core\Shared\Application\FormToken => FormToken::fromQuery($query));
    }

    /** @return iterable<string, array{array<array-key, mixed>}> */
    public static function malformedTokens(): iterable
    {
        $sig = str_repeat('a', 64);

        yield 'missing nonce' => [['ts0' => '1', 'ts' => '1', 'sig' => $sig]];

        foreach (['', str_repeat('b', 31), str_repeat('b', 33), str_repeat('B', 32), str_repeat('b', 32) . "\n", ['b']] as $i => $nonce) {
            yield 'invalid nonce ' . $i => [['ts0' => '1', 'ts' => '1', 'nonce' => $nonce, 'sig' => $sig]];
        }

        yield 'sig array' => [['ts0' => '1', 'ts' => '1', 'nonce' => str_repeat('b', 32), 'sig' => ['x']]];

        yield 'ts0 array' => [['ts0' => ['1'], 'ts' => '1', 'nonce' => str_repeat('b', 32), 'sig' => $sig]];

        yield 'uppercase hex' => [['ts0' => '1', 'ts' => '1', 'nonce' => str_repeat('b', 32), 'sig' => strtoupper($sig)]];

        yield 'short sig' => [['ts0' => '1', 'ts' => '1', 'nonce' => str_repeat('b', 32), 'sig' => 'abc']];

        yield 'long sig' => [['ts0' => '1', 'ts' => '1', 'nonce' => str_repeat('b', 32), 'sig' => $sig . 'a']];

        yield 'sig with newline' => [['ts0' => '1', 'ts' => '1', 'nonce' => str_repeat('b', 32), 'sig' => $sig . "\n"]];

        yield 'leading zero' => [['ts0' => '01', 'ts' => '1', 'nonce' => str_repeat('b', 32), 'sig' => $sig]];

        yield 'negative' => [['ts0' => '-1', 'ts' => '1', 'nonce' => str_repeat('b', 32), 'sig' => $sig]];

        yield 'decimal' => [['ts0' => '1.5', 'ts' => '1', 'nonce' => str_repeat('b', 32), 'sig' => $sig]];

        yield 'too long' => [['ts0' => '12345678901234567', 'ts' => '1', 'nonce' => str_repeat('b', 32), 'sig' => $sig]];

        yield 'empty ts' => [['ts0' => '1', 'ts' => '', 'nonce' => str_repeat('b', 32), 'sig' => $sig]];

        yield 'missing sig' => [['ts0' => '1', 'ts' => '1', 'nonce' => str_repeat('b', 32)]];
    }

    public function testNoQueryKeysGiveNoToken(): void
    {
        self::assertNull(FormToken::fromQuery(['form' => 'contact']));
    }

    private function tokens(string $at = self::NOW, ?NonceSource $random = null): FormTokens
    {
        return new FormTokens(new FixedClock($at), $random ?? new SecureNonceSource(), self::SECRET);
    }

    private function now(): int
    {
        return new FixedClock(self::NOW)->now()->getTimestamp();
    }

    /** @param int $ts0 and $ts Unix seconds */
    private function forge(string $form, int $ts0, int $ts, string $secret = self::SECRET): FormToken
    {
        $nonce = str_repeat('7', 32);

        return new FormToken($ts0, $ts, $nonce, hash_hmac('sha256', $form . '|' . $ts0 . '|' . $ts . '|' . $nonce, $secret));
    }

    private function assertRejected(Rejection $expected, callable $call): void
    {
        try {
            $call();
        } catch (Rejected $rejected) {
            self::assertSame($expected, $rejected->reason);

            return;
        }

        self::fail('Expected the rejection ' . $expected->value);
    }
}
