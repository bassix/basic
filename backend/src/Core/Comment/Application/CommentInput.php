<?php

declare(strict_types=1);

namespace App\Core\Comment\Application;

use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Domain\AccountName;
use Symfony\Component\String\UnicodeString;

/** Guest identity and messages are normalized; live account names remain exact snapshots. Validation never echoes values. */
final readonly class CommentInput
{
    public const int NAME_MAX = 60;
    public const int EMAIL_MAX = 254;
    public const int MESSAGE_MIN = 2;
    public const int MESSAGE_MAX = 2000;

    public string $name;
    public string $email;
    public string $message;
    public string $hash;

    public function __construct(Submission $submission, ?string $accountName = null)
    {
        $this->name = $accountName ?? $this->normalize($submission->fields['name'] ?? '', false);
        $this->email = trim($submission->email, ' ');
        $this->message = $this->normalize($submission->fields['message'] ?? '', true);
        $this->hash = hash('sha256', $this->message);
    }

    public function validate(bool $guest = true): void
    {
        $violations = [];
        $lengths = [
            'name'    => [mb_strlen($this->name), 1, $guest ? self::NAME_MAX : AccountName::MAX_LENGTH],
            'message' => [mb_strlen($this->message), self::MESSAGE_MIN, self::MESSAGE_MAX],
        ];

        foreach ($lengths as $field => [$length, $min, $max]) {
            $code = match (true) {
                0 === $length  => 'required',
                $length < $min => 'too_short',
                $length > $max => 'too_long',
                default        => null,
            };

            if (null !== $code) {
                $violations[] = ['field' => $field, 'code' => $code];
            }
        }
        $emailValid = mb_strlen($this->email) <= self::EMAIL_MAX && MailConfiguration::isAddress($this->email);

        if ($guest && !$emailValid) {
            $violations[] = ['field' => 'email', 'code' => '' === $this->email ? 'required' : 'invalid'];
        }

        if ([] !== $violations) {
            throw new Rejected(Rejection::Validation, violations: $violations);
        }
    }

    private function normalize(string $text, bool $multiline): string
    {
        $text = str_replace(["\r\n", "\r"], "\n", $text);
        $text = new UnicodeString($text)->normalize()->toString();
        // Keep only joiners that shape an emoji or a joining-script word; strip isolated invisible controls.
        $text = (string) preg_replace('/(?<![\p{Arabic}\p{M}])\x{200C}|\x{200C}(?!\p{Arabic})/u', '', $text);
        $text = (string) preg_replace_callback('/\X/u', $this->grapheme(...), $text);
        $format = '(?![\x{200C}\x{200D}])\p{Cf}';
        $pattern = $multiline ? '/[^\P{Cc}\n]|' . $format . '/u' : '/\p{Cc}|' . $format . '/u';
        $text = (string) preg_replace($pattern, '', $text);
        $text = (string) preg_replace('/\n[\h]*\n(?:[\h]*\n){2,}/u', "\n\n\n", $text);

        return trim($text);
    }

    /** @param array<string> $match */
    private function grapheme(array $match): string
    {
        return (string) preg_replace('/^\x{200D}+|\x{200D}+$/u', '', $match[0]);
    }
}
