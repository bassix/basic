<?php

declare(strict_types=1);

namespace App\Core\Insights\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Insights\Application\InsightsDisabled;
use App\Core\Insights\Application\InsightsPolicy;
use App\Core\Insights\Application\RecordUsage;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\HttpKernel\Exception\UnsupportedMediaTypeHttpException;

/**
 * Reads the raw JSON body of `POST /api/telemetry` (the operation does not deserialize): the switch, the declared and the
 * actual size and the media type before anything is parsed (nginx already caps the body at 8k), then the opt-out signals, which are answered like a counted visit and read nothing
 * further (R-34-03). The origin check is the CSRF listener's (a hurdle, not proof), the limits and the schema are
 * {@see RecordUsage}'s.
 *
 * @implements ProcessorInterface<mixed, null>
 */
final readonly class TelemetryProcessor implements ProcessorInterface
{
    public const int MAX_BODY_BYTES = 4096;

    public function __construct(private RecordUsage $record, private InsightsPolicy $policy)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): null
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new BadRequestHttpException();
        }

        // switched off: like an unknown address, whatever the request carries (Sec-GPC included)
        if (!$this->policy->enabled()) {
            throw new NotFoundHttpException();
        }

        if ((int) $request->headers->get('Content-Length') > self::MAX_BODY_BYTES) {
            throw new HttpException(Response::HTTP_REQUEST_ENTITY_TOO_LARGE);
        }

        if (1 !== preg_match('~^application/json\s*(?:;|$)~i', trim((string) $request->headers->get('Content-Type')))) {
            throw new UnsupportedMediaTypeHttpException();
        }
        $body = $request->getContent();

        if (\strlen($body) > self::MAX_BODY_BYTES) {
            throw new HttpException(Response::HTTP_REQUEST_ENTITY_TOO_LARGE);
        }

        $privacySignal = '1' === $request->headers->get('Sec-GPC') || '1' === $request->headers->get('DNT');

        if ($this->policy->respectPrivacySignals() && $privacySignal) {
            return null;
        }

        try {
            $payload = json_decode($body, true, 4, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        if (!\is_array($payload) || array_is_list($payload) && [] !== $payload) {
            throw new BadRequestHttpException();
        }

        try {
            ($this->record)($request->getClientIp() ?? '', (string) $request->headers->get('User-Agent'), $payload);
        } catch (InsightsDisabled) {
            throw new NotFoundHttpException();
        }

        return null;
    }
}
