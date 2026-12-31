<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Identity\Application\AccountComments;
use App\Core\Shared\Application\AntiSpam\Submission;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/**
 * A comment of a signed-in customer (plan 31, 4.1 and 6.1) under the rules of Comments, which decide about the module, the
 * post, the form token and the windows. The comment carries the id of the person (R-31-124), so the erasure of one leaves
 * those of a colleague alone, and the name the person sees of themselves: one that only staff typed is never published
 * (R-31-70).
 *
 * The customer's lock is held until the comment is stored, so none attaches itself to a customer who is being closed or
 * deleted: customer, then comment admission, then mail admission.
 */
final readonly class SubmitCustomerComment
{
    public function __construct(
        private CustomerAccounts $accounts,
        private AccountComments $comments,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
    ) {
    }

    /** @throws AccessDeniedException when the account ended after the request was let in */
    public function __invoke(string $accountId, CustomerId $customer, int $securityVersion, Submission $submission): void
    {
        $lock = $this->locks->createLock(CustomerSignIn::lockKey($customer));
        $lock->acquire(true);

        try {
            $account = $this->accounts->find($accountId);

            if (!$account instanceof CustomerAccount || !$account->active || $account->securityVersion !== $securityVersion || !$account->belongsTo($customer)) {
                throw new AccessDeniedException();
            }
            $this->comments->submit($submission, $account->personId->value, $account->displayName);
        } finally {
            $lock->release();
        }
    }
}
