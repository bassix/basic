<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\AntiSpam\SubmissionValidator;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Domain\ComposedText;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;

/**
 * Field rules of the contact form (R-31-02): name 2 to 100, a valid e-mail address (surrounding spaces trimmed) without CR,
 * LF, tabs or inner spaces,
 * subject up to 150, message 10 to 5,000 characters, `consent` exactly true only when acknowledgement is required, plus the rules of the registered extensions. Control
 * characters are refused everywhere (line breaks and tabs only in the message). Every violation names the field and a
 * code (`required`, `too_short`, `too_long`, `invalid`), never the value (R-95-37).
 */
final readonly class ContactSubmissionValidator implements SubmissionValidator
{
    public const string EMAIL_FIELD = 'email';
    public const int NAME_MIN = 2;
    public const int NAME_MAX = 100;
    public const int SUBJECT_MAX = 150;
    public const int MESSAGE_MIN = 10;
    public const int MESSAGE_MAX = 5000;

    /** @param iterable<ContactFormExtensionInterface> $extensions */
    public function __construct(
        #[AutowireIterator('app.contact_form_extension')]
        private iterable $extensions,
        #[Autowire('%app.contact.require_acknowledgement%')]
        private bool $requireAcknowledgement = false,
    ) {
    }

    public function violations(Submission $submission): array
    {
        $fields = $submission->fields;
        // Only spaces are trimmed: a CR, LF or tab at either end stays and makes the address invalid (R-95-50).
        $email = trim($submission->email, ' ');
        $codes = [
            'name'            => $this->text($fields['name'] ?? null, self::NAME_MIN, self::NAME_MAX),
            self::EMAIL_FIELD => '' === $email ? 'required' : (MailConfiguration::isAddress($email) ? null : 'invalid'),
            'subject'         => $this->text($fields['subject'] ?? null, 0, self::SUBJECT_MAX),
            'message'         => $this->text($fields['message'] ?? null, self::MESSAGE_MIN, self::MESSAGE_MAX, true),
            'consent'         => $this->requireAcknowledgement && !$submission->consent ? 'required' : null,
        ];
        $violations = [];

        foreach ($codes as $field => $code) {
            if (null !== $code) {
                $violations[] = ['field' => $field, 'code' => $code];
            }
        }

        foreach ($this->extensions as $extension) {
            $violations = [...$violations, ...$extension->violations($submission)];
        }

        return $violations;
    }

    /** `null` when the value satisfies the rule; a missing value is `required` only when a minimum exists. */
    private function text(?string $value, int $min, int $max, bool $multiline = false): ?string
    {
        if (null === $value) {
            return $min > 0 ? 'required' : null;
        }

        // 1: a control character; false: malformed UTF-8 (the no-JS adapter passes raw form data).
        if (0 !== preg_match($multiline ? '/[^\P{Cc}\n\r\t]/u' : '/\p{Cc}/u', $value)) {
            return 'invalid';
        }
        $value = trim($value);
        $length = mb_strlen($value);

        return match (true) {
            $length < $min                                                                => 'too_short',
            $length > $max || (!$multiline && mb_strlen(ComposedText::of($value)) > $max) => 'too_long',
            default                                                                       => null,
        };
    }
}
