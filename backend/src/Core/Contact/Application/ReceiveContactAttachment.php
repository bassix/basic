<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Contact\Domain\ContactAttachment;
use App\Core\Media\Application\DocumentRejected;
use App\Core\Media\Application\DocumentTooLarge;
use App\Core\Media\Application\MediaStorageBusy;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FormToken;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\DependencyInjection\Attribute\Target;
use Symfony\Component\RateLimiter\RateLimiterFactoryInterface;
use Symfony\Component\Uid\Uuid;

/**
 * The upload step of a contact request with attachments (#1027), `POST /api/contact/attachments`. The checks run in the
 * order of the contact form and the cheap ones first (R-95-11, R-95-40): honeypot (a filled one is answered like a
 * success, nothing is stored), form token (signature, purpose, expiry; the minimum time is the submission's business, so
 * a visitor who picks a file at once is not dropped), the upload limiter (fail closed: the store is storage), the size,
 * the extension of the policy, the quotas, and only then the content check of {@see ContactAttachmentTypes} on the file and again
 * on the stored copy. The visitor receives a random token of which only the hash is kept; a request names it to claim
 * the file ({@see ContactAttachments::claim()}). Whatever is never claimed expires ({@see self::PENDING_SECONDS}).
 */
final readonly class ReceiveContactAttachment
{
    /** Lifetime of an unclaimed upload: the lifetime of the form token it was uploaded with. */
    public const int PENDING_SECONDS = 7200;

    /** The unclaimed bytes of all visitors together; a full quota answers 429 until uploads expire. */
    public const int PENDING_BYTES_MAX = 512 * 1024 * 1024;

    /** Uploads one form session may hold unclaimed: twice the files a request may carry, so that replacing a file works. */
    private const int PENDING_FACTOR = 2;

    private const int NAME_MAX = 255;

    /** Bytes of a client name looked at at all: the name is cut here before any sanitizing runs on it. */
    private const int NAME_BYTES = 1024;

    public function __construct(
        private ContactAttachmentPolicy $policy,
        private ContactAttachments $attachments,
        private ContactAttachmentFiles $files,
        private ContactAttachmentOwner $owners,
        private FormTokens $tokens,
        private ClientKey $keys,
        private Clock $clock,
        private MediaWriteLock $writeLock,
        #[Target('contact_attachment')]
        private RateLimiterFactoryInterface $limiter,
    ) {
    }

    /**
     * @param array<array-key, mixed> $form the token fields `ts0`, `ts`, `nonce`, `sig` as posted
     *
     * @throws Rejected                 `token_invalid`, `token_expired`, `rate_limited`, `store_unavailable` or `validation` (the quota of this form)
     * @throws MediaStorageBusy         a backup holds the storage; nothing was kept
     * @throws ContactAttachmentRefused the size or the content is not acceptable
     */
    public function __invoke(string $client, string $honeypot, array $form, string $path, int $size, string $clientName): ReceivedAttachment
    {
        $name = self::name($clientName);

        if ('' !== $honeypot) {
            return new ReceivedAttachment(bin2hex(random_bytes(16)), $name, $size);
        }
        $token = $this->token($form);
        $this->consume($client);

        if ($size < 1 || $size > $this->policy->maxBytes) {
            throw new ContactAttachmentRefused($size < 1 ? ContactAttachmentRefused::INVALID : ContactAttachmentRefused::TOO_LARGE);
        }
        $extension = strtolower(pathinfo($name, \PATHINFO_EXTENSION));

        if (!$this->policy->allows($extension)) {
            throw new ContactAttachmentRefused(ContactAttachmentRefused::INVALID);
        }
        $since = $this->clock->now()->modify(\sprintf('-%d seconds', self::PENDING_SECONDS));
        $owner = $this->owners->of($client, $token->ts0);

        if ($this->attachments->pendingOf($owner, $since) >= self::PENDING_FACTOR * $this->policy->maxFiles) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'file', 'code' => 'invalid']]);
        }

        if ($this->attachments->pendingBytes($since) + $size > self::PENDING_BYTES_MAX || !$this->files->hasRoom($this->policy->maxBytes)) {
            throw new Rejected(Rejection::RateLimited, 600);
        }
        $mime = $this->inspect($path, $extension);
        $id = Uuid::v7()->toRfc4122();
        $secret = bin2hex(random_bytes(16));

        // File and row are written under the media-write lock that bin/backup.sh holds for its whole run: a backup never
        // captures the one without the other.
        $stored = $this->writeLock->run(function () use ($id, $path, $extension, $mime, $secret, $name, $owner): int {
            try {
                // Bounded copy, then the same check on the stored copy: a source that changes in between is not trusted.
                $stored = $this->files->put($id, $path, $this->policy->maxBytes + 1);
                $storedPath = $this->files->path($id) ?? throw new \RuntimeException('Attachment storage failed.');

                if ($stored > $this->policy->maxBytes) {
                    throw new ContactAttachmentRefused(ContactAttachmentRefused::TOO_LARGE);
                }
                $this->inspect($storedPath, $extension);
                $this->attachments->add(new ContactAttachment($id, hash('sha256', $secret), $owner, $name, $mime, $stored, $this->clock->now()));

                return $stored;
            } catch (\Throwable $failure) {
                $this->files->remove($id);

                throw $failure;
            }
        });

        return new ReceivedAttachment($secret, $name, $stored);
    }

    /** The display name of a client: no path, markup, control or format characters (the RTL override included), at most 255 characters. */
    public static function name(string $clientName): string
    {
        $name = strip_tags(mb_scrub(substr($clientName, 0, self::NAME_BYTES)));
        $parts = preg_split('~[/\\\\]~u', $name);
        $name = false === $parts || [] === $parts ? '' : end($parts);
        $name = preg_replace('/[\p{Cc}\p{Cf}]/u', '', $name) ?? '';

        if (class_exists(\Normalizer::class)) {
            $normalized = \Normalizer::normalize($name, \Normalizer::FORM_C);
            $name = \is_string($normalized) ? $normalized : $name;
        }
        $name = trim(mb_substr(trim($name), 0, self::NAME_MAX));

        return '' === $name || '.' === $name || '..' === $name ? 'attachment' : $name;
    }

    /** @param array<array-key, mixed> $form */
    private function token(array $form): FormToken
    {
        $token = FormToken::fromQuery(array_intersect_key($form, ['ts0' => 1, 'ts' => 1, 'nonce' => 1, 'sig' => 1])) ?? throw new Rejected(Rejection::TokenInvalid);
        $this->tokens->verify(FormTokens::CONTACT, $token);

        return $token;
    }

    private function consume(string $client): void
    {
        try {
            $limit = $this->limiter->create($this->keys->hash($client))->consume();
        } catch (\Throwable $failure) {
            throw new Rejected(Rejection::StoreUnavailable, previous: $failure);
        }

        if (!$limit->isAccepted()) {
            throw new Rejected(Rejection::RateLimited, max(1, $limit->getRetryAfter()->getTimestamp() - $this->clock->now()->getTimestamp()));
        }
    }

    private function inspect(string $path, string $extension): string
    {
        try {
            return ContactAttachmentTypes::inspect($path, $extension);
        } catch (DocumentTooLarge $failure) {
            throw new ContactAttachmentRefused(ContactAttachmentRefused::TOO_LARGE, $failure);
        } catch (DocumentRejected $failure) {
            throw new ContactAttachmentRefused(ContactAttachmentRefused::INVALID, $failure);
        }
    }
}
