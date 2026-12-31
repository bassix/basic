<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Security;

use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** Consume explicit route flags, never infer sensitivity from a permission name or a client path. */
final class FreshActions
{
    public static function requires(bool|string|null $flag, Request $request): bool
    {
        if (is_bool($flag)) {
            return $flag;
        }

        if (!in_array($flag, ['media_bulk', 'page_bulk', 'comment_bulk'], true)) {
            throw new AccessDeniedException('Missing freshness policy.');
        }
        $raw = $request->getContent();

        if (strlen($raw) > 32000) {
            throw new HttpException(413);
        }

        try {
            $body = json_decode($raw, false, 5, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        if (!$body instanceof \stdClass) {
            throw new BadRequestHttpException();
        }

        if ('comment_bulk' === $flag) {
            return match ($body->action ?? null) {
                'approve', 'unapprove', 'spam', 'not_spam', 'trash', 'restore' => false,
                'delete'                                                       => true,
                default                                                        => throw new AccessDeniedException('Unknown bulk operation.'),
            };
        }

        if ('page_bulk' === $flag) {
            return match ($body->action ?? null) {
                'trash', 'restore', 'withdraw', 'publish' => false,
                'delete'                                  => true,
                default                                   => throw new AccessDeniedException('Unknown bulk operation.'),
            };
        }

        return match ($body->action ?? null) {
            'move'   => false,
            'delete' => true,
            default  => throw new AccessDeniedException('Unknown bulk operation.'),
        };
    }
}
