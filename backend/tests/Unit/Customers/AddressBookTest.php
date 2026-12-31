<?php

declare(strict_types=1);

namespace App\Tests\Unit\Customers;

use App\Core\Customers\Application\AddressBook;
use App\Core\Customers\Application\AddressStore;
use App\Core\Customers\Application\PostalInput;
use App\Core\Customers\Domain\Customer;
use App\Core\Customers\Presentation\AddressVoter;
use App\Core\Identity\Application\AccountScope;
use App\Core\Identity\Application\SignedInDevices;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Security\Core\Authentication\Token\TokenInterface;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Authorization\Voter\VoterInterface;
use Symfony\Component\Security\Core\User\UserInterface;

#[Group('critical')]
final class AddressBookTest extends TestCase
{
    public function testTheCustomerProfileDoesNotAuthorizeAnotherOwnersAddress(): void
    {
        $owner = self::createStub(UserInterface::class);
        $owner->method('getUserIdentifier')->willReturn('owner');
        $token = self::createStub(TokenInterface::class);
        $token->method('getUser')->willReturn($owner);
        $token->method('getRoleNames')->willReturn(['ROLE_CUSTOMER', 'ROLE_ADMIN']);
        $voter = new AddressVoter();
        self::assertSame(VoterInterface::ACCESS_GRANTED, $voter->vote($token, 'owner', ['OWN_ADDRESS']));
        self::assertSame(VoterInterface::ACCESS_DENIED, $voter->vote($token, 'other', ['OWN_ADDRESS']));
    }

    public function testPostalLimitsAndCatalogue(): void
    {
        $input = new PostalInput(__DIR__ . '/../../../../frontend/libs/core/contexts/customers/countries.json');
        $valid = ['name' => str_repeat('海', 100), 'street' => 'North Road', 'postalCode' => ' 00123 ', 'city' => 'Łódź', 'phone' => '+48 (0) 12-34', 'country' => 'PL'];
        self::assertSame('00123', $input->read($valid)['postalCode']);

        foreach ([['company' => "a\u{202E}b"], ['country' => 'ZZ'], ['country' => 'pl'], ['phone' => '+++'], ['phone' => '()'], ['phone' => '123 ext 4'], ['street' => "a\nb"], ['city' => '  '], ['name' => $valid['name'] . 'x']] as $invalid) {
            try {
                $input->read($invalid + $valid);
                self::fail('Unexpected valid address.');
            } catch (Rejected $e) {
                self::assertSame(array_key_first($invalid), $e->violations[0]['field']);
            }
        }
    }

    public function testFullBookRejectsCreationBeforeWriting(): void
    {
        $access = self::createStub(AccountScope::class);
        $access->method('within')->willReturnCallback(static fn (?string $target, callable $work): mixed => $work('owner'));
        $store = self::createStub(AddressStore::class);
        $store->method('get')->willReturn(new Customer('owner', 'v1', 'first'));
        $store->method('count')->willReturn(50);
        $authorization = self::createStub(AuthorizationCheckerInterface::class);
        $authorization->method('isGranted')->willReturn(true);
        $transaction = $this->createMock(Transaction::class);
        $transaction->expects(self::never())->method('runWriting');
        $book = new AddressBook($access, $store, $transaction, $authorization, new PostalInput(''), self::createStub(Clock::class), SignedInDevices::PAGE_SIZE);

        try {
            $book->write('create', null, ['version' => 'v1']);
            self::fail('A full book accepted another address.');
        } catch (Rejected $error) {
            self::assertSame(Rejection::Validation, $error->reason);
            self::assertSame([['field' => 'addresses', 'code' => 'too_many']], $error->violations);
        }
    }

    public function testDefaultTransitions(): void
    {
        $book = new Customer('owner');

        foreach ([['create', 'a', 'a'], ['create', 'b', 'a'], ['edit', 'b', 'a'], ['default', 'b', 'b'], ['remove', 'b', 'a'], ['create', 'c', 'a'], ['remove', 'c', 'a'], ['remove', 'a', null]] as $i => [$op,$id,$expected]) {
            $book = $book->changed($op, $id, 'b' === $id ? 'a' : null, (string) $i);
            self::assertSame($expected, $book->default);
        }
    }
}
