<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Infrastructure\Session;

use Symfony\Component\HttpFoundation\Session\Storage\MetadataBag;
use Symfony\Component\HttpFoundation\Session\Storage\NativeSessionStorageFactory;

/**
 * The session storage of the customer area: the options of the staff session (flags, lifetimes, garbage collection)
 * with the customer cookie name and the customer table (plan 31, section 5.2).
 */
final class CustomerSessionStorage
{
    /** @param array<string, mixed> $options the framework's session options (`session.storage.options`) */
    public static function factory(array $options, string $cookie, CustomerSessionHandler $handler, MetadataBag $metadata): NativeSessionStorageFactory
    {
        // As the framework does for the staff storage: with `cookie_secure: auto` the cookie is Secure over HTTPS.
        return new NativeSessionStorageFactory(['name' => $cookie] + $options, $handler, $metadata, 'auto' === ($options['cookie_secure'] ?? null));
    }
}
