<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\AntiSpam;

use App\Core\Shared\Application\FormToken;
use App\Core\Shared\Application\Rejected;
use Symfony\Component\HttpFoundation\Request;

/**
 * One public form submission as the chain sees it (R-31-02 payload): the client address as the request reported it
 * (never a client header the proxy chain did not vouch for), the honeypot `hp`, the parsed token `ts0`/`ts`/`nonce`/`sig`
 * (`null` when missing or malformed), the e-mail, `consent` (true only for the JSON `true`; the no-JS adapter maps its
 * checkbox before building the payload), the `locale` of the request and the visitor's text fields for the heuristic and
 * the duplicate hash; `extra` is the build-out's JSON object of additional fields (R-31-04) as decoded. The validator
 * (R-31-02) and the duplicate guard receive this object and nothing else, so every validated input is here.
 */
final readonly class Submission
{
    /** Payload keys that are not visitor text. */
    private const array RESERVED = ['hp' => 1, 'ts0' => 1, 'ts' => 1, 'nonce' => 1, 'sig' => 1, 'challenge' => 1, 'consent' => 1, 'locale' => 1, 'email' => 1, 'extra' => 1, 'attachments' => 1];

    /**
     * @param array<string, string> $fields
     * @param array<string, mixed>  $extra
     * @param list<string>          $attachments the upload tokens of the files the visitor attached (#1027), opaque to the chain
     */
    public function __construct(
        public string $form,
        public string $client,
        public string $email,
        public string $honeypot,
        public ?FormToken $token,
        public array $fields,
        public bool $consent = false,
        public string $locale = '',
        public ?string $challenge = null,
        public array $extra = [],
        public array $attachments = [],
    ) {
    }

    /** @param array<array-key, mixed> $payload the decoded JSON body or the form fields of the no-JS adapter */
    public static function fromRequest(Request $request, string $form, array $payload): self
    {
        return self::fromPayload($form, $request->getClientIp() ?? '', $payload);
    }

    /** @param array<array-key, mixed> $payload */
    public static function fromPayload(string $form, string $client, array $payload): self
    {
        $token = array_map(static fn (mixed $value): mixed => \is_int($value) && $value > 0 ? (string) $value : $value, array_intersect_key($payload, ['ts0' => 1, 'ts' => 1, 'nonce' => 1, 'sig' => 1]));
        $honeypot = $payload['hp'] ?? '';
        $fields = $extra = [];

        foreach (\is_array($payload['extra'] ?? null) ? $payload['extra'] : [] as $key => $value) {
            if (\is_string($key)) {
                $extra[$key] = $value;
            }
        }

        foreach (array_diff_key($payload, self::RESERVED) as $key => $value) {
            if (\is_string($key) && \is_string($value)) {
                $fields[$key] = $value;
            }
        }

        try {
            $parsed = FormToken::fromQuery($token);
        } catch (Rejected) {
            $parsed = null;
        }

        return new self(
            $form,
            $client,
            \is_string($payload['email'] ?? null) ? $payload['email'] : '',
            \is_scalar($honeypot) ? (string) $honeypot : 'filled',
            $parsed,
            $fields,
            true === ($payload['consent'] ?? null),
            \is_string($payload['locale'] ?? null) ? $payload['locale'] : '',
            \is_string($payload['challenge'] ?? null) ? $payload['challenge'] : null,
            $extra,
            \is_array($payload['attachments'] ?? null) ? array_values(array_filter($payload['attachments'], is_string(...))) : [],
        );
    }

    /**
     * Every visitor text for the content heuristic: the fields and the string values of `extra`, by position (a key that
     * exists in both never hides a value).
     *
     * @return list<string>
     */
    public function texts(): array
    {
        return [...array_values($this->fields), ...array_values(array_filter($this->extra, is_string(...)))];
    }

    public function text(): string
    {
        return implode("\n", $this->texts());
    }
}
