<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Monolog\Handler\TestHandler;
use Monolog\Level;
use Symfony\Contracts\HttpClient\HttpClientInterface;

/**
 * Collects every observable channel of a canary run (R-95-60): status, headers and body of each answer plus all log
 * records written while answering it. `bodies` holds the 200 answers by URL, `warnings` the placeholder keys that were
 * logged as warnings.
 */
final class ChannelRecorder
{
    /** @var list<string> */
    public array $channels = [];

    /** @var array<string, string> */
    public array $bodies = [];

    public ?string $etag = null;

    /** @var list<string> */
    public array $warnings = [];

    /** @param \Closure(): TestHandler $handler resolves the current handler: the client reboots the kernel between requests and with it the handler */
    public function __construct(private readonly HttpClientInterface $client, private readonly \Closure $handler)
    {
    }

    /** @param array<string, string> $headers */
    public function request(string $method, string $url, array $headers = []): int
    {
        $response = $this->client->request($method, $url, ['headers' => $headers + ['Accept' => 'application/json']]);
        $status = $response->getStatusCode();
        $this->channels[] = $method . ' ' . $url . ' ' . $status . "\n" . json_encode($response->getHeaders(false)) . "\n" . $response->getContent(false);

        if (200 === $status) {
            $this->bodies[$url] = $response->getContent();
            $this->etag = $response->getHeaders()['etag'][0];
        }

        $handler = ($this->handler)();

        foreach ($handler->getRecords() as $record) {
            if (Level::Warning === $record->level && isset($record->context['placeholder'])) {
                $this->warnings[] = $record->context['placeholder'];
            }
            $this->channels[] = 'log ' . $record->level->name . ' ' . $record->message . json_encode([$record->context, $record->extra]);
        }
        $handler->clear();

        return $status;
    }

    /** All channels plus the published OpenAPI document as one searchable text. */
    public function everything(string $projectDir): string
    {
        $openApi = file_get_contents($projectDir . '/../docs/api/openapi.json');

        if (false === $openApi) {
            throw new \RuntimeException('docs/api/openapi.json is missing');
        }

        return implode("\n", [...$this->channels, $openApi]);
    }
}
