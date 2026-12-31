<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Mail\Domain\MailIntentId;
use App\Core\Mail\Domain\MessageId;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Domain\MailAddress;

/**
 * Reads a delivery status notification (RFC 3464) defensively (R-33-30): the input is untrusted, bounded and only
 * matched by line patterns. It never decodes MIME, follows links or evaluates anything. A report is usable only with
 * exactly one final recipient, a known action, a well-formed status and one single name of one of our mails
 * ({@see originals()}); everything else is `null`. Other programs also write a UUID into their Message-ID, and the old
 * ending is known to everybody, so the Message-ID is handed on whole and compared with the one that went out. Whether the
 * report is about a mail that this site really sent is not decided here (MailProof).
 */
final class DsnParser
{
    public const int MAX_BYTES = 262144;

    public function parse(string $raw): ?DsnReport
    {
        if ('' === $raw || \strlen($raw) > self::MAX_BYTES || str_contains($raw, "\0")) {
            return null;
        }
        $raw = $this->unfolded($raw);
        $recipients = $this->all('/^Final-Recipient:[ \t]*rfc822;[ \t]*([^\s<>]{3,254})[ \t]*$/im', $raw);
        $actions = $this->all('/^Action:[ \t]*(failed|delayed|delivered|relayed|expanded)[ \t]*$/im', $raw);
        $statuses = $this->all('/^Status:[ \t]*([245]\.\d{1,3}\.\d{1,3})\b/im', $raw);

        if (1 !== \count($recipients) || 1 !== \count($actions) || 1 !== \count($statuses) || !MailConfiguration::isAddress($recipients[0])) {
            return null;
        }
        [$head, $parts] = explode("\n\n", $raw, 2) + [1 => ''];
        $names = $this->originals($head, $parts);

        // A field that names a mail and says anything but one identifier: nobody can tell which mail is meant.
        if (null === $names) {
            return null;
        }
        [$ids, $messageIds] = $names;
        $messageId = $messageIds[0] ?? null;
        $ours = null !== $messageId && $this->isOurs($messageId);
        $mails = array_values(array_unique($ours ? [...$ids, substr($messageId, 1, 36)] : $ids));

        // The one decision: one mail of ours, with at most one Message-ID, whoever made it. Two would be a mixed-up or forged
        // report. A foreign one is handed on: only the mark of the mail tells whether a relay put it there.
        if (\count($messageIds) > 1 || 1 !== \count($mails) || 1 !== preg_match('/^' . MailIntentId::PATTERN . '$/D', $mails[0])) {
            return null;
        }
        $own = 1 === preg_match('/^Message-ID[ \t]*:[ \t]*(<[^<>\s]{1,200}>)[ \t]*$/im', $head, $match) ? strtolower($match[1]) : null;
        $proofs = array_values(array_unique($this->all('/^' . MailProof::HEADER . ':[ \t]*([0-9a-f]{32})[ \t]*$/im', $raw)));

        return new DsnReport($own, $mails[0], strtolower($recipients[0]), strtolower($actions[0]), $statuses[0], 1 === \count($proofs) ? $proofs[0] : null, $ours ? $messageId : null, null !== $messageId && !$ours);
    }

    /** Why a report about a failure could not be read: it names a mail of this site and is broken, or it is about another mail. Null for everything that is no such report. */
    public function unread(string $raw): ?string
    {
        if (\strlen($raw) > self::MAX_BYTES || 1 !== preg_match('/^Final-Recipient:/im', $raw) || 1 !== preg_match('/^Action:[ \t]*(failed|delayed)\b/im', $raw)) {
            return null;
        }

        return 1 === preg_match('/^X-Basic-Intent:|@basic\.invalid>/im', $raw) ? 'unreadable' : 'other_mail';
    }

    /** @return list<string> the first Message-IDs in it that have the form of ours, wherever they stand: `References`, `In-Reply-To`, the returned mail */
    public function messageIds(string $raw): array
    {
        preg_match_all('/<[^<>]*>/', strtolower($raw), $found);

        return \array_slice(array_values(array_filter(array_unique($found[0]), $this->isOurs(...))), 0, 5);
    }

    /**
     * Every name the report gives to the original mail, each one whole and once, also those that are none of ours. Headers
     * count in every part, so among the returned headers
     * (`text/rfc822-headers`), in the returned mail (`message/rfc822`), in the status (`message/delivery-status`) and in the
     * text for people, where Exchange repeats them. A new header belongs into this list and nowhere else:
     *
     * - `X-Basic-Intent`: our own header, returned with the mail; the id alone.
     * - `Original-Envelope-Id`: the id given with the envelope, which the status returns (RFC 3464, 2.2.1); the id alone.
     * - `Message-ID`: the one of the returned mail. In the head of the report it is the name of the report itself.
     * - `X-Original-Message-ID`: Google names the original with it in the status.
     * - `Original-Message-ID`: the same by the standard for notifications (RFC 8098, 3.2.5).
     *
     * `In-Reply-To` and `References` are not among them: in a returned mail they name other mails of its thread. Only the log
     * looks at them ({@see messageIds()}).
     *
     * @return array{list<string>, list<string>}|null the ids of the mail, and the Message-IDs in brackets; null when one of these
     *                                                fields does not hold exactly one identifier
     */
    private function originals(string $head, string $parts): ?array
    {
        // The Message-ID of the report itself goes first; the old syntax allows a space before the colon (RFC 5322, 4.5).
        $text = preg_replace('/^Message-ID[ \t]*:.*$/im', '', $head) . "\n" . $parts;
        preg_match_all('/^(X-Basic-Intent|Original-Envelope-Id|(?:X-)?(?:Original-)?Message-ID)[ \t]*:(.*)$/im', $text, $fields, \PREG_SET_ORDER);
        $ids = [];
        $messageIds = [];

        foreach ($fields as [, $field, $value]) {
            $name = $this->identifier($value);

            if (null === $name) {
                return null;
            }

            if ('' === $name) {
                continue;
            }

            if (str_ends_with(strtolower($field), 'message-id')) {
                $ours = '<' . strtolower($name) . '>';
                // Ours is known in any case. Two foreign ones that differ in it are two.
                $messageIds[] = $this->isOurs($ours) ? $ours : '<' . $name . '>';
            } else {
                $ids[] = strtolower($name);
            }
        }

        return [array_values(array_unique($ids)), array_values(array_unique($messageIds))];
    }

    /**
     * The one identifier that a field holds, without its brackets. The value is not searched for one: it is one, or it is
     * ambiguous. Only comments and the blanks around may stand beside it. The brackets may be missing, as some servers drop
     * them. An identifier is printable ASCII with at most one @, and without blanks, brackets, quotation marks, commas and
     * semicolons, so two of ours never pass as one.
     *
     * @return string|null empty when the field says nothing, null when it says anything else
     */
    private function identifier(string $value): ?string
    {
        $plain = preg_replace('/\((?:[^()\\\\]|\\\\.|(?R))*+\)/', ' ', $value);

        // Comments nested so deeply that they cannot be read hide what stands beside them.
        if (null === $plain) {
            return null;
        }
        $plain = trim($plain, " \t");

        if ('' === $plain) {
            return '';
        }
        $name = str_starts_with($plain, '<') && str_ends_with($plain, '>') ? substr($plain, 1, -1) : $plain;
        $run = '[^\x00-\x20\x7f-\xff<>(),;@"]++';

        return 1 === preg_match('/^' . $run . '(?:@' . $run . ')?$/D', $name) ? $name : null;
    }

    /** The id of a mail at a host, with nothing before or behind: the form of ours, the new one and the old one. */
    private function isOurs(string $messageId): bool
    {
        return 1 === preg_match('/^<' . MailIntentId::PATTERN . '@([^<>@]+)>$/D', $messageId, $match) && MailAddress::isDomain($match[1]) && MessageId::fits($messageId);
    }

    /** Every line end counts as one. A header goes on in the next line when that begins with a space, even if there is nothing else in it (RFC 5322, 2.2.3 and 4.2). */
    private function unfolded(string $raw): string
    {
        return (string) preg_replace('/(?<!\n)\n(?=[ \t])/', '', str_replace(["\r\n", "\r"], "\n", $raw));
    }

    /** @return list<string> */
    private function all(string $pattern, string $raw): array
    {
        preg_match_all($pattern, $raw, $matches);

        return array_slice(array_map(strtolower(...), $matches[1]), 0, 5);
    }
}
