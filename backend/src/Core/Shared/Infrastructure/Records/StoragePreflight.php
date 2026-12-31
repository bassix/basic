<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Records;

use App\Core\Shared\Application\Records\RecordsRefused;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Looks at every existing file and folder that an export, an import or a replay behind it can touch (#2600), before the first write and
 * before a lock is taken, and once more under the lock. The replays run in the ledgers and stores of Contact, Newsletter, Identity and
 * Mail: they write to the erasure logs, set the mode of the lock file and delete private files. Their other locks lie in the database.
 */
final readonly class StoragePreflight
{
    public function __construct(
        private CarriedTables $carried,
        private SnapshotLease $lease,
        #[Autowire('%kernel.project_dir%/var/data/carry-over')]
        private string $folder,
    ) {
    }

    /**
     * @param string|null $recordFile the file of an import
     *
     * @throws RecordsRefused it names the path and what to do
     */
    public function check(?string $recordFile = null): void
    {
        PrivateFiles::inspectFolder(\dirname($this->lease->path()));
        PrivateFiles::inspectFile($this->lease->path(), written: true);

        foreach ($this->carried->logs() as $log) {
            PrivateFiles::inspectFolder(\dirname($log->logPath()));
            PrivateFiles::inspectFile($log->logPath(), written: true, closed: true);
        }

        foreach ($this->carried->files() as $store) {
            PrivateFiles::inspectFolder($store->root());

            foreach (PrivateFiles::entries($store) as $name) {
                $path = $store->root() . '/' . $name;

                if (1 === preg_match($store->folders(), $name)) {
                    PrivateFiles::inspectFolder($path);
                } elseif (PrivateFiles::belongs($store, $name) || str_contains($name, '/')) {
                    // In a folder of the store every name counts: an erasure also deletes the unfinished files of the mail store there.
                    PrivateFiles::inspectFile($path);
                }
            }
        }
        PrivateFiles::inspectFolder($this->folder, closed: true);

        if (null !== $recordFile) {
            PrivateFiles::inspectFile($recordFile);
        }
    }
}
