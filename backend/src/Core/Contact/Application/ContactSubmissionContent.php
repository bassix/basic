<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Contact\Domain\ContactRequest;
use App\Core\Shared\Application\AntiSpam\Submission;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;

/** One projection for the duplicate lookup and the stored request. */
final readonly class ContactSubmissionContent
{
    /** @param iterable<ContactFormExtensionInterface> $extensions */
    public function __construct(
        #[AutowireIterator('app.contact_form_extension')]
        private iterable $extensions,
        private ContactAttachmentPolicy $policy,
        private ContactAttachments $attachments,
        private ContactAttachmentOwner $owners,
    ) {
    }

    /** @return array{hash: string, extra: array<string, mixed>}|null Unverified uploads cannot match a duplicate. */
    public function of(Submission $submission): ?array
    {
        $ids = $this->uploadIds($submission);

        if (null === $ids) {
            return null;
        }
        $declared = [];

        foreach ($this->extensions as $extension) {
            $declared += $extension->fields();
        }
        $extra = array_map(static fn (mixed $value): mixed => \is_string($value) ? trim($value) : $value, array_intersect_key($submission->extra, $declared));
        $fields = $submission->fields;
        $hash = ContactRequest::contentHash($fields['name'] ?? '', $submission->email, $fields['subject'] ?? null, $fields['message'] ?? '', $extra, $ids);

        return ['hash' => $hash, 'extra' => $extra];
    }

    /** @return list<string>|null */
    private function uploadIds(Submission $submission): ?array
    {
        if ([] === $submission->attachments) {
            return [];
        }
        $tokens = array_values(array_unique($submission->attachments));

        if ($this->policy->enabled && \count($tokens) <= $this->policy->maxFiles) {
            $ids = $this->attachments->ownedIds($tokens, $this->owners->of($submission->client, $submission->token->ts0 ?? 0));

            if (\count($ids) === \count($tokens)) {
                return $ids;
            }
        }

        return null;
    }
}
