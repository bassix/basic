<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;

final class SettingsBody
{
    private const int MAX_BYTES = 32768;

    /**
     * @param array<string, mixed> $context the state context of API Platform
     *
     * @return array<array-key, mixed> the members of the JSON object in the body
     */
    public static function read(array $context): array
    {
        $request = $context['request'] ?? null;
        $body = $request instanceof Request ? $request->getContent() : throw new BadRequestHttpException();

        if (\strlen($body) > self::MAX_BYTES) {
            throw new HttpException(Response::HTTP_REQUEST_ENTITY_TOO_LARGE);
        }

        try {
            $payload = json_decode($body, true, 16, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        // `{}` and `[]` both decode to an empty array: only a body that is a JSON object counts.
        return \is_array($payload) && str_starts_with(ltrim($body), '{') ? $payload : throw new BadRequestHttpException();
    }
}
