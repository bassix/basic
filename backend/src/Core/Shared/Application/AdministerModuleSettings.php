<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Component\Lock\LockFactory;

final readonly class AdministerModuleSettings
{
    public function __construct(private ModuleSchema $schema, private ModuleSettings $store, private LockFactory $locks)
    {
    }

    /** @param array<array-key,mixed> $values
     * @return array<string,mixed>
     */
    public function replace(string $id, array $values): array
    {
        $confirmed = false;

        if (ModuleRegistry::STATISTICS === $id && array_key_exists('confirmPrivacySignals', $values)) {
            $confirmed = $values['confirmPrivacySignals'];

            if (!is_bool($confirmed)) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'confirmPrivacySignals', 'code' => 'invalid']]);
            }
            unset($values['confirmPrivacySignals']);
        }
        $this->schema->check($id, $values);
        $lock = $this->locks->createLock('site-settings');
        $lock->acquire(true);

        try {
            if (ModuleRegistry::STATISTICS === $id && !$confirmed && false === $values['respectPrivacySignals']
                && true === $this->store->all(true)[$id]['respectPrivacySignals']) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'confirmPrivacySignals', 'code' => 'confirmation_required']]);
            }
            $this->store->save($id, array_intersect_key($values, $this->schema->fields[$id]));

            return $this->store->read($id);
        } finally {
            $lock->release();
        }
    }
}
