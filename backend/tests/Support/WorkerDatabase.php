<?php

declare(strict_types=1);

namespace App\Tests\Support;

/** The database of one ParaTest worker (#1057, #1955). Server databases are created by bin/backend-test-databases.php. */
final class WorkerDatabase
{
    public const string SERVER_DATABASE = '(?<database>[a-z0-9_]+_test)(?<worker>(?:_[0-9]+)?)';

    /**
     * The one form of address for a server database, for this class and for bin/backend-test-databases.php, which drops databases. The raw
     * text has to match: parse_url() would repair a malformed address. No other option is accepted, because Doctrine lets `dbname` or
     * `host` in the options win over the address, and the databases created would not be the ones that the tests use.
     * For `localhost` and port 0 the MySQL driver ignores the port and takes the local socket; 127.0.0.1 names the server that is meant.
     */
    public const string SERVER_ADDRESS = '~^(?<scheme>mysql|postgresql)://(?<user>[A-Za-z0-9_]+):(?<password>[^\s:/?#@[:cntrl:]]+)@(?<host>(?!localhost:)[a-z0-9.-]+):(?<port>[1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5])'
        . '/' . self::SERVER_DATABASE . '(?<options>(?:\?(?&option)(?:&(?&option))*)?)$(?(DEFINE)(?<option>(?:serverVersion|charset)=[A-Za-z0-9._-]+))~D';

    /**
     * The token of a ParaTest worker, otherwise empty. TEST_TOKEN alone does not say it: tests/Performance/run-publication.php sets one
     * for its locks and brings a database of its own.
     */
    public static function worker(string|false $paratest, mixed $token): string
    {
        return '1' === $paratest && \is_string($token) ? $token : '';
    }

    /**
     * `var/test.db` becomes `var/test-2.db`, `/basic_test?…` becomes `/basic_test_2?…`. An address that belongs to this worker already
     * stays: child processes inherit it together with the token. Two workers must never share a server database, so any other address of a
     * server engine is refused.
     */
    public static function url(string $engine, string $url, string $token): string
    {
        if (1 !== preg_match('/^[0-9]+$/', $token)) {
            return $url;
        }

        if ('sqlite' === $engine) {
            return preg_replace('/\.db$/', '-' . $token . '.db', $url) ?? $url;
        }

        if (1 !== preg_match(self::SERVER_ADDRESS, $url, $part) || !in_array($part['worker'], ['', '_' . $token], true)) {
            throw new \RuntimeException('A parallel run on a server database needs a DATABASE_URL with host, port, account and password, a database name that ends in "_test" and no options but serverVersion and charset; write 127.0.0.1 for localhost.');
        }

        return substr($url, 0, strlen($url) - strlen($part['worker'] . $part['options'])) . '_' . $token . $part['options'];
    }
}
