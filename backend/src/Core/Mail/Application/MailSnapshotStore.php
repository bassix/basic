<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Mail\Domain\MailArchive;
use App\Core\Mail\Domain\MailIntent;

interface MailSnapshotStore
{
    /** @param array{subject:string,html:string,text:string} $preview
     * @return array{path:string,bytes:string,sidecarSha256:string} existing orphan bytes win after a crash before the DB write
     */
    public function stage(MailIntent $intent, string $bytes, array $preview): array;

    /** Throws on missing or changed evidence; callers must never re-render a prepared intent. */
    public function read(MailIntent $intent): string;

    /**
     * Admit a delivery against erasure and retain the file lease through its external side effect.
     * Budget writes precede this call; the callback must not write to the database or acquire another lease.
     * Result writes follow it. An erased, replaced or no-longer-owned snapshot is never reconstructed.
     *
     * @template T
     *
     * @param callable(string): T $deliver
     *
     * @return T
     */
    public function useForDelivery(MailIntent $intent, callable $deliver, ?MailArchive $archive = null): mixed;

    /** @return array{subject:string,html:string,text:string,headers:string} */
    public function preview(MailIntent $intent): array;

    public function delete(MailIntent $intent): void;

    /** Idempotent erasure by the durable job's deterministic relative path, including its sidecar. */
    public function deletePath(string $relativePath): void;
}
