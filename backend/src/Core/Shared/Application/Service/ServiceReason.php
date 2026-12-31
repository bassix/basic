<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Service;

/**
 * The closed list of reason codes of the service contract (#2121). A state carries at most one of them, never a text of
 * the service; each code implies the state it is reported with.
 */
enum ServiceReason: string
{
    /** Jobs are waiting; the number is how many. */
    case Queued = 'queued';
    case Unloaded = 'unloaded';
    case Loading = 'loading';

    /** The service is taken by another run; the number is the minutes until it is free, if known. */
    case Busy = 'busy';
    case Memory = 'memory';
    case Maintenance = 'maintenance';

    /** A code outside this list, as the backend reports it. */
    case Other = 'other';
    case ModelMissing = 'model_missing';
    case Timeout = 'timeout';
    case Refused = 'refused';
    case Dns = 'dns';
    case Tls = 'tls';

    /** The health answer had another status than 200; the number is that status. */
    case Status = 'status';
    case Auth = 'auth';
    case Invalid = 'invalid';

    /** A code a service sends outside the list becomes `other`. */
    public static function fromCode(string $code): self
    {
        return self::tryFrom($code) ?? self::Other;
    }

    public function state(): ServiceState
    {
        return match ($this) {
            self::Queued                                                                                                    => ServiceState::Ok,
            self::Unloaded, self::Loading, self::Busy, self::Memory, self::Maintenance, self::Other                         => ServiceState::Standby,
            self::ModelMissing, self::Timeout, self::Refused, self::Dns, self::Tls, self::Status, self::Auth, self::Invalid => ServiceState::Down,
        };
    }
}
