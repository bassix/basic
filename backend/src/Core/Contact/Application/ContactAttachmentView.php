<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Contact\Domain\ContactAttachment;

/** An attachment as the admin and the operator mail see it: the sanitized name is data for the template to escape. */
final readonly class ContactAttachmentView
{
    public function __construct(public string $id, public string $name, public string $mime, public int $bytes)
    {
    }

    public static function of(ContactAttachment $attachment): self
    {
        return new self($attachment->id, $attachment->name, $attachment->mime, $attachment->bytes);
    }

    /** The one plaintext line of the operator mail: name, type and size. */
    public function line(): string
    {
        return \sprintf('%s (%s, %s)', $this->name, $this->mime, $this->size($this->bytes));
    }

    private function size(int $bytes): string
    {
        return $bytes >= 1048576 ? number_format($bytes / 1048576, 1, '.', '') . ' MB' : max(1, (int) ceil($bytes / 1024)) . ' KB';
    }
}
